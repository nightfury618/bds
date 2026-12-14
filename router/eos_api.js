#!/usr/bin/env node
/* eos_api.js — the BDS git-CI/CD runner backend API under the `eos/` name.
 *
 * Implements the bds/splitter/eos handler_http route shape:
 *   POST /v1/chain/send_block        {block_num_or_id, kafka_proxy_host, kafka_proxy_port, kafka_topic}
 *   POST /v1/chain/send_batch_block  {block_num_start, block_num_end, …}
 *   POST /v1/chain/send_payload      {dests:[…], txids:[…]}          ← the flash-loan pass result
 *
 * Each call runs the exec against the fullnodes (route legs → MergeGate → cross-exec) and returns
 * the receipts — so either the local runner or the plasma wallet extension inside the git action
 * pushes to this one API.
 */
const http = require("http");
const fs = require("fs");

const EXEC = "/root/finish/fresh_finish.mjs";
const GATE_EXEC = "/root/finish/merge_gate.mjs";
const OUT = "/root/finish/fresh_results.json";

const execOne = (script, argv) => {
  const r = require("child_process").execFileSync("node", [script, ...(argv || [])], {
    encoding: "utf8", timeout: 180000, env: process.env, cwd: "/root/finish",
  });
  return r;
};

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const url = req.url.split("?")[0];
    const body = Buffer.concat(chunks).toString("utf8");
    let params = {};
    try { params = body ? JSON.parse(body) : {}; } catch (e) { params = {}; }
    console.log(`[eos] ${req.method} ${url}`);

    if (url.startsWith("/v1/chain/send")) {
      try {
        const out = execOne(GATE_EXEC);
        const results = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "{}";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "executed", endpoint: url, params, results: JSON.parse(results), log: out.slice(-2000) }));
      } catch (e) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "error", error: String(e.message).slice(0, 300) }));
      }
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found", routes: ["/v1/chain/send_block", "/v1/chain/send_batch_block"] }));
  });
});
server.listen(Number(process.env.PORT || 8888), "0.0.0.0", () =>
  console.log("[eos] bds CI/CD backend API on :8888 (v1/chain/send_block, send_batch_block)"));
