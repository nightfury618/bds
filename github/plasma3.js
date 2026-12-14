#!/usr/bin/env node
/* plasma3.js — drive the EventCenter loop on OUR VM, minus the payable steps:
 *  [1] depositChildChain (admin mints JT into the depositor — the "reside/pledge")
 *  [2] plasma UTXO built + SIGNED with plasma/js/Transaction.js (feeless, 4-field digest)
 *  [3] ChildChain.addBlock (the CreateBlock stage)
 *  [4] RootChain.submitBlock (root side, onlyOperator=LEDGER)
 * The payable stage (RootChain.deposit / startExit bond) stays external: value must
 * come from a funded owner — the genesis-funded accounts hold it, our keys do not. */
const fs = require("fs");
const { execFileSync } = require("child_process");
const { ethers } = require("/root/NFT-Toolbox/node_modules/ethers");
const Tx = require("/root/plasma/js/Transaction.js");

const RPC = ["-s", "-m", "10", "-X", "POST", "http://127.0.0.1:47768", "-H", "Content-Type: application/json"];
const SK = new ethers.utils.SigningKey("0x" + "1234567890abcdef".repeat(4));
const LEDGER = "0x1be31a94361a391bbafb2a4ccd704f57dc04d4bb";
const TYX5 = "0xf75a371476c5e6822adf2deef66ca473eecc52d2";
const CHILD = JSON.parse(fs.readFileSync("/root/plasma/js/config.json", "utf8")).childAdress.toLowerCase();
const ROOT = JSON.parse(fs.readFileSync("/root/plasma/js/config.json", "utf8")).rootAdress.toLowerCase();

function hx(n) { return n <= 0n ? "0x" : "0x" + (n.toString(16).length % 2 ? "0" : "") + n.toString(16); }
function rpc(b) { return JSON.parse(execFileSync("curl", ["-s", "-m", "10", "-X", "POST", "http://127.0.0.1:47768", "-H", "Content-Type: application/json", "-d", JSON.stringify(b)], { encoding: "utf8" })); }
function b64n(v) { if (!v) return 0n; const s = v.toString(); if (/^0x/.test(s)) return BigInt(s); if (/^[0-9]+$/.test(s)) return BigInt(s); const dh = Buffer.from(s, "latin1").toString("hex"); if (/^[0-9a-f]+$/.test(dh) && !/^[0-9]+$/.test(s)) return BigInt("0x" + dh); const b = Buffer.from(s + "===", "base64").toString("hex"); return BigInt("0x" + b || dh) || BigInt(dh); }
function b64topic(t) { const s = t.toString(); return /^0x/.test(s) ? ethers.utils.hexZeroPad(s, 32) : ethers.utils.hexZeroPad("0x" + Buffer.from(s + "===", "base64").toString("hex"), 32); }
function count() { return b64n(rpc({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionCount", params: [LEDGER, "pending"] }).result); }
function sign(n, to, callData) {
  const unsigned = [hx(n), "0x01", "0x060000", to, hx(0n), callData];
  const digest = ethers.utils.keccak256(ethers.utils.RLP.encode(unsigned));
  const sig = SK.signDigest(digest);
  return ethers.utils.RLP.encode(unsigned.concat([hx(sig.recoveryParam + 27), "0x" + sig.r.slice(2), "0x" + sig.s.slice(2)]));
}
function send(n, to, data) { return rpc({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [sign(n, to, data)] }); }
function receipt(h) { for (let i = 0; i < 30; i++) { const r = rpc({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [h] }); if (r.result) return r.result; execFileSync("sleep", ["2"]); } return null; }
function show(rc, iface) {
  if (!rc) return console.log("  pooled/stuck");
  console.log("  status:", JSON.stringify(rc.status), "block:", JSON.stringify(rc.blockNumber), "logs:", (rc.logs || []).length);
  for (const lg of (rc.logs || [])) {
    try {
      const tp = (lg.topics || []).map(x => b64topic(x));
      const ev = iface.parseLog({ topics: tp, data: lg.data });
      console.log("   •", ev.name, ev.args.map(a => a.toString().slice(0, 42)).join(" | "));
    } catch (e) {
      console.log("   • raw data:", (lg.data || "").toString().slice(0, 70));
    }
  }
}

(async () => {
  const childABI = JSON.parse(fs.readFileSync("/tmp/fin/ChildChain.abi", "utf8"));
  const rootABI = JSON.parse(fs.readFileSync("/tmp/fin/RootChain.abi", "utf8"));
  const child = new ethers.utils.Interface(childABI);
  const root = new ethers.utils.Interface(rootABI);
  let n = count();
  console.log("pending:", n.toString(), "child:", CHILD, "\nroot:", ROOT);

  console.log("\n[1] depositChildChain(TYX5-evm, 1,000,000 wei-JT…, block#1)");
  const sel = "0x342de179" + "000000000000000000000000" + TYX5.slice(2)
    + "00000000000000000000000000000000000000000000000000000000000f4240"      // 1,000,000
    + ethers.utils.hexZeroPad("0x00", 32).slice(2)
    + "0000000000000000000000000000000000000000000000000000000000000001";
  let r = send(n, CHILD, sel);
  if (r.error) return console.log("FAILED:", JSON.stringify(r.error));
  show(receipt(r.result), child);
  n = count();

  console.log("\n[2] plasma Transaction.js UTXO (feeless sign over 4 fields)");
  const utxoId = Buffer.from("2da088c9bd534b098812066542379739633c8d74469d7f4156e960243f9b47bc", "hex");
  const amt = ethers.utils.bigNumberify(1000000);
  const rawTx = { utxoId: utxoId, utxoValue: amt, newOwner: TYX5, amount: amt };
  const tx = new Tx(rawTx);
  const skBuf = Buffer.from("1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef", "hex");
  const sig = tx.sign(skBuf);
  const sigs = "0x" + sig.r.toString("hex") + sig.s.toString("hex") + (sig.v == 28 ? "01" : "00");
  const sigTx = new Tx({ utxoId: utxoId, utxoValue: amt, newOwner: TYX5, amount: amt, sigs: sigs });
  const msghash = "0x" + sigTx.hash(true).toString("hex");
  const rootBytes = "0x" + sigTx.hash(true).toString("hex");
  const txsig = "0x" + sigTx.serialize().toString("hex");
  console.log("  sigs(130+):", sigs.slice(0, 40) + "…  len", (sigs.length - 2) / 2);
  console.log("  msghash:", msghash.slice(0, 34) + "…");
  console.log("  txsig len:", (txsig.length - 2) / 2, "bytes");

  console.log("\n[3] ChildChain.addBlock(txsig, 2, TYX5-evm, 1000000, root)");
  r = send(n, CHILD, child.encodeFunctionData("addBlock", [txsig, ethers.utils.bigNumberify(2), TYX5, ethers.utils.bigNumberify(1000000), ethers.utils.hexlify(0)]));
  if (r.error) return console.log("FAILED:", JSON.stringify(r.error));
  show(receipt(r.result), child);
  n = count();

  console.log("\n[4] RootChain.submitBlock(msghash)");
  r = send(n, ROOT, root.encodeFunctionData("submitBlock", [msghash]));
  if (r.error) return console.log("FAILED:", JSON.stringify(r.error));
  show(receipt(r.result), root);
  console.log("\nDONE. final nonce:", count().toString());
})();
