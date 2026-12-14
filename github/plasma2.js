#!/usr/bin/env node
/* plasma2.js — deploy Validate library, link + deploy RootChain (ChildChain already @0xa6625d…),
 * rewrite EventCenter config, and attempt the seed deposit. */
const fs = require("fs");
const { execFileSync } = require("child_process");
const { ethers } = require("/root/NFT-Toolbox/node_modules/ethers");
const RPC = ["-s", "-m", "10", "-X", "POST", "http://127.0.0.1:47768", "-H", "Content-Type: application/json"];
const SK = new ethers.utils.SigningKey("0x" + "1234567890abcdef".repeat(4));
const LEDGER = "0x1be31a94361a391bbafb2a4ccd704f57dc04d4bb";
function hx(n) { return n <= 0n ? "0x" : "0x" + (n.toString(16).length % 2 ? "0" : "") + n.toString(16); }
function rpc(b) { return JSON.parse(execFileSync("curl", ["-s", "-m", "10", "-X", "POST", "http://127.0.0.1:47768", "-H", "Content-Type: application/json", "-d", JSON.stringify(b)], { encoding: "utf8" })); }
function b64n(v) { if (!v) return 0n; const s = v.toString(); if (/^0x/.test(s)) return BigInt(s); if (/^[0-9]+$/.test(s)) return BigInt(s); const dh = Buffer.from(s, "latin1").toString("hex"); if (/^[0-9a-f]+$/.test(dh) && !/^[0-9]+$/.test(s)) return BigInt("0x" + dh); const b = Buffer.from(s + "===", "base64").toString("hex"); return BigInt("0x" + b || dh) || BigInt(dh); }
function count() { return b64n(rpc({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionCount", params: [LEDGER, "pending"] }).result); }
function sign(n, to, callData, value) {
  const unsigned = [hx(n), "0x01", "0x060000", to === null ? "0x" : to, hx(BigInt(value || 0)), /^0x/.test(callData) ? callData : "0x" + callData];
  const digest = ethers.utils.keccak256(ethers.utils.RLP.encode(unsigned));
  const sig = SK.signDigest(digest);
  return ethers.utils.RLP.encode(unsigned.concat([hx(sig.recoveryParam + 27), "0x" + sig.r.slice(2), "0x" + sig.s.slice(2)]));
}
function send(n, to, data, v) { return rpc({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [sign(n, to, data, v)] }); }
function receipt(h) { for (let i = 0; i < 25; i++) { const r = rpc({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [h] }); if (r.result) return r.result; execFileSync("sleep", ["2"]); } return null; }
function addrAt(n) { return ethers.utils.getContractAddress({ from: LEDGER, nonce: ethers.utils.hexValue(n) }).toLowerCase(); }
function codeLen(a) { const c = rpc({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [a, "latest"] }).result; return c === "0x" ? 0 : (c.length - 2) / 2; }

(async () => {
  let p = count();
  console.log("pending:", p.toString());
  const LIB = addrAt(p);
  console.log("[1] Validate library ->", LIB, "@n" + p.toString());
  let r = send(p, null, "0x" + fs.readFileSync("/tmp/fin/Validate.bin", "utf8").trim().replace(/^0x/, ""));
  if (r.error) return console.log("lib fail", JSON.stringify(r.error));
  receipt(r.result);
  console.log("  code bytes:", codeLen(LIB));
  p = count();

  console.log("[2] relink RootChain.bin with Validate @" + LIB);
  const raw = fs.readFileSync("/tmp/fin/RootChain.bin", "utf8").trim().replace(/^0x/, "");
  const linked = raw.split("__Validate.sol:Validate__").join(LIB.replace(/^0x/, ""));
  const ROOT = addrAt(p);
  console.log("[3] RootChain ->", ROOT, "@n" + p.toString());
  r = send(p, null, "0x" + linked);
  if (r.error) return console.log("root fail", JSON.stringify(r.error));
  receipt(r.result);
  console.log("  code bytes:", codeLen(ROOT));
  const CHILD = addrAt(p - 1n);
  console.log("  (ChildChain assumed at previous nonce):", CHILD, "codeBytes:", codeLen(CHILD));

  // find ChildChain address: check code; if empty, deploy it now.
  let A_CHILD = CHILD, A_ROOT = ROOT;
  if (codeLen(A_CHILD) === 0) {
    console.log("[3b] ChildChain missing -> deploying fresh");
    const CC = addrAt(p + 1n);
    r = send(p + 1n, null, "0x" + fs.readFileSync("/tmp/fin/ChildChain.bin", "utf8").trim().replace(/^0x/, ""));
    if (r.error) return console.log("child fail", JSON.stringify(r.error));
    receipt(r.result);
    A_CHILD = CC;
    console.log("  ChildChain ->", A_CHILD, "code:", codeLen(A_CHILD));
  }

  fs.copyFileSync("/root/plasma/js/config.json", "/root/plasma/js/config.json.orig");
  fs.writeFileSync("/root/plasma/js/config.json", JSON.stringify({
    rooturl: "http://127.0.0.1:47768",
    childurl: "http://127.0.0.1:47768",
    rootwsurl: "ws://127.0.0.1:47768",
    childwsurl: "ws://127.0.0.1:47768",
    rootAdress: A_ROOT,
    childAdress: A_CHILD,
    privateKey: "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
    rootAdmin: LEDGER,
    childAdmin: LEDGER
  }, null, 2));
  console.log("\nEventCenter config wired:\n  root  =", A_ROOT, "\n  child =", A_CHILD);

  console.log("\n[4] seed deposit(2 wei) attempt @next");
  p = count();
  const d = send(p, A_ROOT, "0x" + "d0e30db0", 2n); // deposit() selector
  if (d.error) console.log("  deposit:", JSON.stringify(d.error).slice(0, 130)); else {
    const rc = receipt(d.result);
    console.log("  deposit rc:", JSON.stringify(rc && rc.status), "block:", JSON.stringify(rc && rc.blockNumber), "logs:", rc && (rc.logs || []).length);
  }
})();
