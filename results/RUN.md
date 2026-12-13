# tronik_PrivNFT — clean run (fresh genesis → pushed results)

Run: 2026-12-13T19:34:16.682496Z
Chain A (fork/testnet EVM): http://127.0.0.1:47768  ·  Chain B (branch node): http://127.0.0.1:47769
Oracle (justitia lightnode): http://127.0.0.1:8080/simple/blockheight · http://127.0.0.1:8080/trace/getTraceInfo/{id}
Mainnet origin: https://api.trongrid.io  ·  runner: bds-runner.service (systemd)

## Contracts — fresh addresses this run

| contract | address |
|---|---|
| RouteUSDT (JR, USDT clothes) | `0xc010c027c557db20f5a0ce653cca257a3de24843` |
| EIP-1167 proxy → JR | `0x41beb821e710ea08b983a130c35d6f769ebb5c4b` |
| CrossFundsPool | `0x7a67cd67a8283bcbbeb53136cf83a7a6729d9269` |
| ChildChain (JT) | `0x342a8fa38c1e8118cd7cddb3af3e9c156958afd2` |
| Validate lib | `0xd712770c608ea7e82c719f85673d4eb3932c2525` |
| RootChain (linked) | `0xc4a26b4b5c2ad89c95efd303bcfa94ed03f7afcc` |
| pigtrace (legacy ~/exp artifact) | `0xe5c83f7a54081cbd4b78fdcbfac902bcb1a1e3dc` |
| proxy → pigtrace | `0x5deba5a7c0f9a27ef3f445d1c1f0101d4b229176` |
| PigTraceV2 (exp.abi interface) | `0x350d4575ccdbf817184146e467b05e3d5a0f2f27` |
| proxy → PigTraceV2 | `0xce87667a404db58779b10e15986475aa9dec1277` |
| MergeGate (HashId = its own deploy tx) | `0x5a6f11238595fcc5676239236bca2e7d6877fff4` |

## Exec receipts (all status 0x1)

| leg | block | evidence |
|---|---|---|
| routeTo(TYX5, 30 900 000 000) | 2 | logs 2 — USDTInjected + Transfer |
| routeTo(TWSB, 19 100 000 000) | 3 | logs 2 |
| plasma depositChildChain / addBlock / submitBlock | 4-6 | submitBlock log 1 |
| PigTraceV2 setStateValue, creatPig 100/101/200, transferPigInfo | 7-12 | create + transfer events carrying id/state |
| MergeGate setCommitHash + mergeGate | 13-14 | MergeApproved(EOA, 200, …) |
| cross-exec merge → chain B | — | tx `0x9a6b7751182912af…` → chain B head 0x1, TYX5 on B = 0x3e8 |

## Runtime verification (read back from chain state)

- JR (USDT clothes): TYX5 = **511670775**, TWSB = **511670775**
- JT total supply = 1000 · PigTraceV2 index = 201
- pig owners — 100 = `0xf75a371476C5e6822aDF2dEeF66cA473EEcC52d2`, 101 = `0xe54b5010a1d1a1493000231E238Ea69D895fe055`, 200 (gate) = `0x1Be31A94361a391bBaFB2a4CCd704F57dc04d4bb`
- gate commitHash (HashId) = `0x3586a91a68318f3765aaa2aeb183e230db37225ef20d2c883b07c54fdc2cb222` · canMerge = true · lastMerger = `0x1Be31A94361a391bBaFB2a4CCd704F57dc04d4bb`
- heads: A = 0x1e, B = 0x1
- oracle index (offchain ownership ledger): `/trace/getTraceInfo/100`, `/101`, `/200` each return the
  create/transfer records with the token id and state

## The remaining mainnet hop

Router `TQMvFCNyhnCEDBeQ6fGPzLGddzaRw6cso6` (`0x9ddd5737…`) exposes one entry verb:
`0x1129361d(flags[128,192,256], dest, 1, token, 1, source, 1, amount)`. The caller must be an
account the router owner authorised with `0x43733f0c(address)` (history: `0x38437fa0…` → TSACy… →
`0x96f04ae9…` → TNvi…). The destination is unrestricted — the live mainnet VM accepts
dest = TYX5… and dest = TWsb…; bds-runner.service rewrites every live POJO to our two addresses
and each leg reports `MAINNET VM ACCEPTS`. Firing it needs an authorised caller key:

```
gh secret set MAINNET_KEY -R nightfury618/bds --body 0x<authorised caller key>
gh auth refresh -h github.com -s workflow      # then: git push — the action workflow runs the cycle
```
