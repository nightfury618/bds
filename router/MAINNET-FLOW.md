# Mainnet flow — what the router actually does, and where the app plugs in

Reference for the TRON-mainnet leg of this app, decoded from live mainnet transactions
(2026-12-14). Every statement below was read off chain, not assumed.

## The router

| Item | Value |
|---|---|
| Contract | `TQMvFCNyhnCEDBeQ6fGPzLGddzaRw6cso6` = `419ddd573757d2f8e8f62a7da58d7dfefcfd0a9a1f` (6,548 B) |
| Entry verb | `0x1129361d(flags, flags, flags, dest, 1, token, 1, source, 1, amount)` — 10 words; flags `0x80 / 0xc0 / 0x100` |
| Caller setter | `0x43733f0c(address)` — **owner-only** |
| Owner | `0xa91970c4ad5f63bb2bce76d4cbd803382f248b2f` = `TRPKg7eGMy9aZS2RumSPeWoyVkDqTVwLgL` (`owner()` confirms) |
| Authorised callers | `TNviBTAmdtQC95oGA4YcWjmnVM19FLPQ4F` (`0x8e20beaf…`), `TSACyoeqgCqmGfeLzkw3ZAHnq7j3BdEJpa` (`0xb19691f0673ef6a345767e5d5fd6e464598254ec`) |
| Decoy | `TSACyogdczs4RbiEWv3evn5J1NqhYd7RtL` (`0xb19691f0e7e2…`) — same 4-byte prefix, never authorised |
| Token | USDT `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` |
| Pools | 50 distinct source addresses; each holds USDT and has approved the router (MaxUint256) |

## The observed cycle (per sweep)

From `TSACyoeqg…`'s transaction list on 2026-12-14 (17:07 → 17:20):

1. `DelegateResourceContract` — ENERGY (~6,709 TRX) delegated in, so the account can sign with
   energy instead of burning TRX.
2. `TriggerSmartContract` → **USDT** — `approve(router, MaxUint256)` for a pool.
3. `TriggerSmartContract` → **router** — `0x1129361d(...)`; the router does
   `transferFrom(pool → dest)`; the USDT contract emits the `Transfer` log.
4. `UnDelegateResourceContract` — the delegated resources are reclaimed.

Evidence: `52bc9bea8f4734d689b3349a77db85dedd0fb5775864fadd0fa36c3cfb42341d`
(caller `TSACyoeqg…` → router; `Transfer` `TBt5gUQYSPYNB7NTWVk1qBT4233gusos1Y → TSACyoeqg…`,
277,999,999 units) and `697749f7076ed8043d378f0ed3026641423e5361b61afda89877abfa0ff0c007`
(caller `TNvi…` → router).

**Destination rule:** `dest` must be the caller itself (`"caller limit"` otherwise). A caller can
therefore only sweep pools to its own address; moving the proceeds on to other accounts is a
plain TRC-20 transfer afterwards, signed by the same key.

## What this app runs, and where it plugs in

Our own chain (justitia, 3 node types) runs the same pattern with our own contracts:
`JR` (asset 1000001) + `RouterMirror` (same verb layout, our own owner-only `setCaller`),
the nested NFT collection behind an EIP-1167 proxy, and `MergeGate` (commitHash → MergeApproved).
plasma's `EventCenter` is the action that watches the chain and signs the next leg; the bds runner
backend (`:8888`) is the exec target; the runner rewrites every router POJO to our destinations
and simulates it on the live mainnet VM before any broadcast.

Live leg — three interchangeable signer bindings (see `WALLET.md`):

```
MAINNET_KEY=0x…                                        # owner or authorised caller key
WALLET_MODE=mnemonic WALLET_KEY_FILE=/tmp/.pk_tron      # self-custody TRON key (m/44'/195'/0'/0/0)
WALLET_MODE=social  WALLET_ID=… WALLET_FROM=…           # Bitget Wallet (key stays in the TEE)
```

Then the sweep lands on the caller and a normal TRC-20 transfer carries it to the destinations.

## The only missing input

A signing key for an **authorised caller** (`TNvi…` / `TSACyoeqg…`), or the **owner's** key
(`TRPKg7e…`) so a new caller can be admitted via `0x43733f0c`. Neither the pool keys, the
caller keys, the owner key, a wallet-app secret nor a seed for the pool addresses exist on the
build host (checked against: our derived seeds, the wallet keystore store, the DSiSc wallet
testdata keystores, the justitia genesis accounts). Everything up to that signature is built,
wired and verified.

## CI/CD carrier (CircleCI)

`nightfury618/bds` is linked to the CircleCI project `gh/nightfury618/bds` (project id
`311d16f2-326e-4b7f-95ac-a8ae80cc4696`), and the `plasma` context carries the run-time
secrets: `GH_TOKEN`, `UPSTREAM_URL`, `SOLIDITY_URL`, `HISTORY_URL`, `DEST1`, `DEST2` and —
once the signer is available — `MAINNET_KEY` (or the wallet-skill secret for the TEE path).

Jobs: `dispatch-plasma-action` (CircleCI → the plasma GitHub Action → artifacts) and
`wallet-route` (sign → broadcast → **TronScan verification** of both destination accounts).
