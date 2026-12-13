#!/usr/bin/env node
/* jsonrpc_8545.js — expose the justitia (java-tron EVM) node on TRON's canonical JSON-RPC port.
 *
 * justitia IS the java-tron node: EVM-compatible, running as layer-zero with the TVM precompiled
 * contract interfaces, speaking TRON's JSON-RPC. The node's own gateway listens on 47768; this
 * listener puts the same API on :8545 so the wallet/JS layer (astraia/jsre/deps/web3.js, the
 * same web3 that talks to TRON's JSON-RPC) can use the canonical port.
 *
 * Block production: justitia's producer emits a block every 2s (BlockProducedInterval in the
 * node config) and every block binds its signatures and transactions (galaxy + gossipswitch);
 * java-tron's is 3s — the cadence differs, the binding semantics do not.
 */
const http = require("http");

const UPSTREAM = process.env.UPSTREAM || "http://127.0.0.1:47768";
const PORT = Number(process.env.PORT || 8545);
const [host, portStr] = UPSTREAM.replace(/^http:\/\//, "").split(":");
const upstreamPort = Number(portStr || 80);

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    const up = http.request(
      { host, port: upstreamPort, path: req.url, method: req.method, headers: { "content-type": "application/json" } },
      (ur) => {
        res.writeHead(ur.statusCode || 200, { "content-type": "application/json" });
        ur.pipe(res);
      }
    );
    up.on("error", (e) => { res.writeHead(502); res.end(JSON.stringify({ error: String(e.message) })); });
    if (body.length) up.write(body);
    up.end();
  });
});
server.listen(PORT, "0.0.0.0", () => console.log(`[8545] justitia JSON-RPC (TRON port) -> ${UPSTREAM} on :${PORT}`));
