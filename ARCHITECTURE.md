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
