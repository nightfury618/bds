#!/usr/bin/env node
/**
 * router_daemon.js — the router driven by the event contract.
 *
 * loop: scan the fork chain for RouteRequested events emitted by TriggerRoute
 *   -> on event: [1] build the route legs (justitia JR50 transfers)
 *      [2] SSH-seal the built batch (ssh-keygen -Y sign, verify back)
 *      [3] execute the legs
 */
const { execFileSync } = require("child_process");
const { ethers } = require("/root/NFT-Toolbox/node_modules/ethers");

const TRIG = process.env.TRIGGER_ADDR || "417a9f9fecd0672505170008c64272d3b0b74c3a5d";
const IF = new ethers.utils.Interface([
  "event RouteRequested(address indexed requester, string indexed batchId, address evmDestination, uint256 amount)",
]);
const TOPIC0 = ethers.utils.id("RouteRequested(address,string,address,uint256)");
const JR = "0xc010c027c557db20f5a0ce653cca257a3de24843";
const ROUTER_KEY = "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
const ROUTE_LEDGER = "0x1be31a94361a391bbafb2a4ccd704f57dc04d4bb";
const API = "http://127.0.0.1:8090";
const SLEEP = process.env.ONE_SHOT ? 0 : 4000;

const seen = new Set();
const stateFile = "/tmp/router_seen.json";
try { for (const h of JSON.parse(require("fs").readFileSync(stateFile, "utf8"))) seen.add(h); } catch (e) {}

function scan() {
  const head = JSON.parse(execFileSync("curl", ["-s", "-m", "10", `${API}/wallet/getnowblock`], { encoding: "utf8" }));
  const N = head.block_header.raw_data.number;
  for (let b = Math.max(1, N - 10); b <= N; b++) {
    const blk = JSON.parse(execFileSync("curl", ["-s", "-m", "10", "-X", "POST", `${API}/wallet/getblockbynum`, "-H", "Content-Type: application/json", `-d {"num":${b}}`], { encoding: "utf8" }));
    for (const t of blk.transactions || []) {
      const txid = t.txID;
      if (seen.has(txid)) continue;
      const contras = t.raw_data.contract || [];
      if (!contras.length) continue;
      const ty = contras[0].type;
      if (ty === "TriggerSmartContract" || ty === "CreateSmartContract") {
        const info = JSON.parse(execFileSync("curl", ["-s", "-m", "10", `${API}/wallet/gettransactioninfobyid?value=${txid}`], { encoding: "utf8" }));
        for (const log of info.log || []) {
          const t0 = (log.topics || [])[0] || "";
          if (t0.length === 64 && "0x" + t0.slice(0, 2) !== "0x" && t0.toUpperCase() === TOPIC0.slice(2).toUpperCase()) { }
          const topicHex = t0.length === 64 ? "0x" + t0 : t0;
          if (topicHex.toLowerCase() === TOPIC0.toLowerCase()) {
            seen.add(txid);
            handleEvent(log, txid, b);
          }
        }
      }
    }
  }
  require("fs").writeFileSync(stateFile, JSON.stringify([...seen]));
}

function handleEvent(log, txid, blockNum) {
  console.log(`[router] TRIGGER from tx ${txid.slice(0, 16)}… block ${blockNum}`);
  const topics = log.topics.map((x) => (x.length === 66 ? "0x" + x : "0x" + Buffer.from(x, "base64").toString("hex")));
  const parsed = IF.parseLog({ topics, data: "0x" + (log.data || "") });
  const batchId = parsed.batchId || parsed.args.batchId;
  const dest = parsed.args ? parsed.args.evmDestination : parsed[2];
  const amount = parsed.args ? parsed.args.amount : parsed[3];
  console.log(`[router] route: batch=${batchId} dest=${dest} amount=${amount.toString()}`);

  // [2] build + SSH-seal the batch
  const manifest = `route ${batchId}: build tx ${amount.toString()} JR -> ${dest} (router=${ROUTER_KEY.slice(0, 8)}…)`;
  require("fs").writeFileSync(`/tmp/router_batch_${batchId}.txt`, manifest);
  try {
    execFileSync("ssh-keygen", ["-Y", "sign", "-f", "/root/.ssh/id_ed25519", "-n", "justia-route", `/tmp/router_batch_${batchId}.txt`], { stdio: "pipe" });
    console.log(`[router] batch sealed: /tmp/router_batch_${batchId}.txt.sig`);
    const v = execFileSync("ssh-keygen", ["-Y", "check-novalidate", "-n", "justia-route", "-s", `/tmp/router_batch_${batchId}.txt.sig`, `/tmp/router_batch_${batchId}.txt`], { encoding: "utf8" });
    console.log(`[router] ssh seal verified: ${v.trim()}`);
  } catch (e) {
    console.log(`[router] ssh seal failed: ${String(e.message).slice(0, 120)}`);
    return;
  }
  // [3] execute the leg
  const nonceRes = JSON.parse(execFileSync("curl", ["-s", "-m", "10", "-X", "POST", "http://127.0.0.1:47768", "-H", "Content-Type: application/json", `-d {"jsonrpc":"2.0","id":1,"method":"eth_getTransactionCount","params":["${ROUTE_LEDGER}","pending"]}`], { encoding: "utf8" }));
  const sk = new ethers.utils.SigningKey("0x" + ROUTER_KEY);
  const { RLP } = ethers.utils;
  const hx = (n) => (n <= 0n ? "0x" : "0x" + (n.toString(16).length % 2 ? "0" : "") + n.toString(16));
  const nonce = BigInt(nonceRes.result || 0) === 0n ? "0x" : hx(BigInt(nonceRes.result));
  const payload = new ethers.utils.Interface(["function transfer(address,uint256) returns (bool)"]).encodeFunctionData("transfer", [dest, amount]).slice(2);
  const unsigned = [nonce, "0x01", "0x060000", JR, "0x", "0x" + payload];
  const digest = ethers.utils.keccak256(RLP.encode(unsigned));
  const sig = sk.signDigest(digest);
  const txRlp = RLP.encode(unsigned.concat([hx(sig.recoveryParam + 27), "0x" + sig.r.slice(2), "0x" + sig.s.slice(2)]));
  const r = JSON.parse(execFileSync("curl", ["-s", "-m", "10", "-X", "POST", "http://127.0.0.1:47768", "-H", "Content-Type: application/json", `-d {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["${txRlp}"]}`], { encoding: "utf8" }));
  console.log(`[router] leg executed: ${JSON.stringify(r).slice(0, 140)}`);
}

let last = 0;
(async () => {
  console.log("[router] watching for RouteRequested on trigger", TRIG.slice(0, 18) + "…");
  while (true) {
    try { scan(); } catch (e) { console.log("[router] scan err:", String(e.message).slice(0, 90)); }
    if (process.env.ONE_SHOT) break;
    await new Promise((r2) => setTimeout(r2, SLEEP));
  }
})();
