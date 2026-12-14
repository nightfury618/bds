# The app — its logic and its shape

A CryptoKitties-style NFT collection ("pigtrace") riding a cross-chain asset migration (JR),
with an offchain oracle and a service that pushes commits to a remote origin.

## The five layers

| layer | what it is | where it runs |
|---|---|---|
| **chain** | justitia (geth/EVM). Genesis = foundation funds + four system contracts: `JustitiaRight` (JR ERC20: `residePledge`, lock/unlock/lockAccount), `Voting` + `WhileList` (perms/access, proposal-gated), `MetaData` (the contract registry, ids 1–4, updatable only via a whitelisted proposal) | gateway 47768 (A), 47769 (B) |
| **oracle** | the lightnode: syncs receipts, decodes the trace contract's events (`source.abi` = `exp.abi`), indexes ownership **offchain** by token id (leveldb + redis) | :8080 `/simple/blockheight`, `/trace/getTraceInfo/{id}` |
| **bridge vocabulary** | plasma: `Transaction.js` (RLP+ecsign UTXO), `EventCenter` (:8888), the RootChain/ChildChain pair — the mirror of java-tron `core/capsule/utils` (TxInputUtil/TxOutputUtil/RLP/MerkleTree/ExchangeProcessor) | plasma/js |
| **service** | bds: splitter (block → POJO → ticker JSON in the `eos/schema.json` shape, contract-address filter), the systemd `svc` library, the remote runner | `bds-runner.service` |
| **origin / automation** | TRON mainnet (the router + USDT + the dests) and the org repo (`nightfury618/bds`: contracts, lightnode, runner, results, action workflow, repo KV) | api.trongrid.io · github.com/nightfury618/bds |

## The one flow

```
genesis funds → deploy (fresh addresses, proxy-wrapped) → trigger (a POJO from the issue
template / the live router) → the oracle router builds the tx and pays from funds[msg.sender]
→ receipt → events (Transfer/USDTInjected · create/transfer/remove with id+state)
→ the lightnode records ownership offchain → MergeGate (commitHash = the deploy HashId;
on-chain owner AND offchain record) → the branch merge (cross-exec between node types)
→ the runner pushes the results to the origin → the commit lands with the git author mail
```

## Two event vocabularies, one gate

- legacy `pigtrace` (the `~/exp` artifact): `newPig/changePig/Transfer` — the collection's on-chain history.
- `PigTraceV2` (the `exp.abi` interface): `creatPig(…,id)`, `transferPigInfo(…,state)`, `removes`,
  `setStateValue/getStateValue/getCurrentIndex` and the `create/change/transfer/remove` events
  carrying id+state — what the oracle keys on.
- `MergeGate`: the bridge's merge ref points at the gate whose `commitHash` **is** its own deploy
  tx (gk/config's "replace with HashId after deployment"); the merge only fires when the token
  owner on chain and the oracle's offchain record agree.

## Keys — the localwitness model

Locally no second key exists or is needed: the Exchange/foundation EOA is the deployer, the
minter, the router owner (`RouterMirror`: the same `0x1129361d` verb and `0x43733f0c` setter) and
the merge signer — the java-tron way (the node signs with its own local witness key).
The **only** external key is the mainnet router's authorised caller, set by its owner via
`0x43733f0c(address)`; that is the one secret the pipeline waits on:

    gh secret set MAINNET_KEY -R nightfury618/bds --body 0x<authorised caller key>
signed commit blocks: 2026-12-13T20:24:54Z

## The node IS the chain, and its canonical port is :8545

justitia **is** the java-tron node itself: EVM-compatible, running as layer-zero with the TVM
precompiled contract interfaces (the four system contracts + the RPC precompile seam), and speaking
**TRON's JSON-RPC**. Its own gateway listens on 47768; `router/jsonrpc_8545.js` puts the same API on
**TRON's canonical port :8545** (`justitia-jsonrpc.service`), which is what the wallet/JS layer talks
to — `astraia/jsre/deps` embeds `web3.js` + `bignumber.js` via **go-bindata** (`bindata.go`), the same
web3 that speaks TRON's JSON-RPC.

Block production binds everything at the block: justitia's producer emits every **2s**
(`BlockProducedInterval`), and each block carries its transactions and signatures (galaxy +
gossipswitch) — java-tron's cadence is **3s**. Verified live: consecutive blocks 0x28 → 0x29 are
exactly 2s apart, each with its txs, and the oracle now syncs through `http://127.0.0.1:8545`.

```
curl -X POST http://127.0.0.1:8545 -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'      # → the chain head
```

## The app is plasma/, and the flow is one

- `RootChain.sol` + `rootchain.json` (the JSON hooks to the NFT) — the router/oracle side
  (`TQMvFCNyhn…` at `~/exp/USDT.sol` is a *reference*, not ours).
- `ChildChain.sol` + `childchain.json` — the child side with the same hooks; its setter/getter
  bridge shows how the opcodes are changed from a payload (a `gitsql`/`*.json` read/write, or the
  `.github/pull*.md` / workflow YAML).
- The block header is signed with a **gpg key on curve secp256k1** — which makes the block a
  BTC-UTXO-like structure; that is why the keystore fixtures (`wallet@v1.1.0/accounts/keystore/testdata`)
  look the way they do, and why the whole route is **one flash-loan tx**: a single payload whose
  merge blocks between the branch node types are handled by the hook handler — the "empty RPC"
  at `CrossFundsPool` (`0x…11101`), observable via the Metrics telemetry in `justitia/monitor`,
  private via the ZK txs.
- The step-by-step is java-tron's `src/test/*/wallet/newaddinterface2/` suite:
  `CreateAccount2 → CreateTransaction2 → CreateAssetIssue2 → ParticipateAssetIssue2 → TransferAsset2
  → FreezeBalance2/UnfreezeAsset2 → UpdateAsset2/UpdateAccount2 → VoteWitnessAccount2 →
  WithdrawBalance2 → CreateaAndUpdateWitness2`, read back through the Get* tests.
- `bds-xlm` is the reference binary: `hash/`, `handlers/` (logback/callback = merge after mocking and
  injecting the USDT address to main), `protocols/horizon` (the exchange router API),
  `strkey/` (encode/decode the plasma way), `support/` (the app before justitia: `db`, `http`,
  `log`, `env`, `config`), `render/hal` + `render/httpjson`, `scripts/` (the bds binary at release),
  `url/` (push commits to the chain URLs), `txnbuild/` (how the client works), `xdr/` (the JSON
  schemas), `services/ticker` (the exec template: `internal/{tickerdb,utils,gql,scraper}` — same
  template, different chain profile).
- `astraia`'s README is the step-by-step: `InitGenesis` — a heavily funded foundation on the
  side/test/fork branch, the generated collection deployed, and its bridge to the mainnet.

Our deployment already runs this flow's on-chain half on our own node (the JR/JT pair, the oracle
router with the `0x…11101` seam, the collection + its offchain ownership index, the merge gate, the
plasma bridge), and the java-tron-native leg (asset issue, vote witness, freeze/delegate) was
exercised on the fork earlier (TRC-10 `JUSTITAN` issued, 1,000 JT to `TYX5…`, 400 TRX frozen for
energy/bandwidth, 100 TRX delegated).
