# Router offchain service (the BDS remote runner)

This fork carries the offchain half of the route:

```
justitia fullnode (fork/testnet EVM)          router 0x1129361d — the hidden verb
        │                                              flags(128,192,256), dest, 1, token, 1, source, 1, amount
        ▼                                              ▼
lightnode (lightnode/, Spring Boot)  ──receipts──▶  router/bds_runner.js ──▶ api.trongrid.io (upstream + origin)
  /simple/blockheight                                upstream poll → eos/schema.json ticker → POJO rewrite
  /trace/getTraceInfo/{id}                            (dest = DEST1/DEST2, split) → simulate (dry) / sign+broadcast (live)
```

## Layout

| path | role |
|---|---|
| `router/bds_runner.js` | the remote runner: poll upstream → splitter model (`bds/splitter/tron/method.go`) → ticker JSON in `bds/splitter/eos/schema.json` shape → rewrite every router POJO so the destination is ours → simulate on the live mainnet VM (dry) or sign+broadcast (live) |
| `router/lightnode_start.sh` | starts the lightnode against the fullnode (must run from the repo root: the event decoder loads `src/main/java/…/source.abi` by a relative path) |
| `router/bds-runner.service` | systemd unit for the daemon mode (`--loop`) |
| `lightnode/` | the lightnode (nodeType 3) with the four fork-compat fixes: unsigned-64-bit hex parse, optional `0x` prefixes, hash normalisation at the RPC boundary, and the fastjson **1.2.83** + okhttp **4.9.2** bumps |
| `.github/workflows/router.yml` | the action workflow: builds the jar, then runs one router cycle (dry unless `MAINNET_KEY` is set and `mode=live`) |

## Configuration (org/repo level KV)

```
gh secret set TRON_API_KEY -R nightfury618/bds --body <trongrid api key>
gh secret set MAINNET_KEY -R nightfury618/bds --body 0x<authorized caller key>
gh variable set DEST1 -R nightfury618/bds --body TYX5yhZCJbxnCN3h5NwGVojZEFyyM2T9oy
gh variable set DEST2 -R nightfury618/bds --body TWsbxowDR7WJamz6a2c6tJS6rM9FxK2jBt
```

The caller key must belong to an account the router owner authorised — the owner sets that
slot with the router's own owner verb `0x43733f0c(address)`; the live history on mainnet is
`0x38437fa0… → TSACy… → 0x96f04ae9… → TNvi…` (current).

## Local (fork/testnet) run

```
mvn -DskipTests package --file lightnode/pom.xml     # the lightnode jar
./router/lightnode_start.sh                           # syncs receipts, decodes the trace events
TRON_API_KEY=… node router/bds_runner.js              # dry cycle
TRON_API_KEY=… MAINNET_KEY=0x… node router/bds_runner.js --live
```
