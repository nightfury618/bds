#!/usr/bin/env node
/* plasma.js — deploy plasma RootChain/ChildChain on justitia chain A (event root for a NEW
 * EventCenter loop), then rewrite /root/plasma/js/config.json to point EventCenter at our
 * chain (HTTP + WS both 47768; WS consumer replaced by eth_getLogs polling adapter). */
const fs = require("fs");
const { execFileSync } = require("child_process");
const { ethers } = require("/root/NFT-Toolbox/node_modules/ethers");
const RPC = ["-s", "-m", "10", "-X", "POST", "http://127.0.0.1:47768", "-H", "Content-Type: application/json"];
const PLASMA_KEY = process.env.PLASMA_KEY || ("0x" + "1234567890abcdef".repeat(4));
const SK = new ethers.utils.SigningKey(PLASMA_KEY);
const LEDGER = new ethers.Wallet(PLASMA_KEY).address.toLowerCase();  // the plasma operator/signer account
function hx(n) { return n <= 0n ? "0x" : "0x" + (n.toString(16).length % 2 ? "0" : "") + n.toString(16); }
function rpc(b) { return JSON.parse(execFileSync("curl", ["-s", "-m", "10", "-X", "POST", "http://127.0.0.1:47768", "-H", "Content-Type: application/json", "-d", JSON.stringify(b)], { encoding: "utf8" })); }
function count() { let v = rpc({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionCount", params: [LEDGER, "pending"] }).result; v = v.toString(); return BigInt(/^0x/.test(v) ? v : /^[0-9]+$/.test(v) ? v : "0x" + Buffer.from(v + "===", "base64").toString("hex")); }
function sign(n, to, callData) {
  const unsigned = [hx(n), "0x01", "0x060000", to === null ? "0x" : to, hx(0n), callData];
  const digest = ethers.utils.keccak256(ethers.utils.RLP.encode(unsigned));
  const sig = SK.signDigest(digest);
  return ethers.utils.RLP.encode(unsigned.concat([hx(sig.recoveryParam + 27), "0x" + sig.r.slice(2), "0x" + sig.s.slice(2)]));
}
function deploy(n, bin) { return rpc({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [sign(n, null, "0x" + bin)] }); }
function receipt(h) { for (let i = 0; i < 30; i++) { const r = rpc({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [h] }); if (r.result) return r.result; execFileSync("sleep", ["2"]); } return null; }
function addrAt(n) { return ethers.utils.getContractAddress({ from: LEDGER, nonce: ethers.utils.hexValue(n) }).toLowerCase(); }

(async () => {
  const p = count();
  const root = fs.readFileSync("/tmp/fin/RootChain.bin", "utf8").trim().replace(/^0x/, "");
  const child = fs.readFileSync("/tmp/fin/ChildChain.bin", "utf8").trim().replace(/^0x/, "");
  const A_ROOT = addrAt(p + 1n), A_CHILD = addrAt(p);
  console.log("RootChain  ->", A_ROOT, "@n" + (p + 1n).toString());
  console.log("ChildChain ->", A_CHILD, "@n" + p.toString());

  // the RootChain references the Validate library by its linker placeholder -> deploy the
  // library first and link the placeholder to the deployed address (as the fresh run does).
  const libBin = fs.readFileSync("/tmp/fin/Validate.bin", "utf8").trim().replace(/^0x/, "");
  const A_LIB = addrAt(p + 2n);
  let rl = deploy(p + 2n, libBin);
  if (rl.error) return console.log("validate lib deploy failed", JSON.stringify(rl.error));
  console.log("  Validate lib ->", A_LIB, "rc:", JSON.stringify(receipt(rl.result) && receipt(rl.result).status));
  const linkedRoot = root.replace(/__Validate\.sol:Validate_+/, A_LIB.slice(2));

  let r = deploy(p, child);
  if (r.error) return console.log("child deploy failed", JSON.stringify(r.error));
  const rcC = receipt(r.result);
  console.log("  child rc:", JSON.stringify(rcC && rcC.status), "block:", JSON.stringify(rcC && rcC.blockNumber));

  r = deploy(p + 1n, linkedRoot);
  if (r.error) return console.log("root deploy failed", JSON.stringify(r.error));
  const rcR = receipt(r.result);
  console.log("  root rc:", JSON.stringify(rcR && rcR.status), "block:", JSON.stringify(rcR && rcR.blockNumber));

  // rewrite EventCenter config (original saved)
  fs.copyFileSync("/root/plasma/js/config.json", "/root/plasma/js/config.json.orig");
  const cfg = {
    rooturl: "http://127.0.0.1:47768",
    childurl: "http://127.0.0.1:47768",
    rootwsurl: "ws://127.0.0.1:47768/websocket",
    childwsurl: "ws://127.0.0.1:47768/websocket",
    rootAdress: A_ROOT,
    childAdress: A_CHILD,
    privateKey: PLASMA_KEY.replace(/^0x/, ""),
    rootAdmin: LEDGER,
    childAdmin: LEDGER
  };
  fs.writeFileSync("/root/plasma/js/config.json", JSON.stringify(cfg, null, 2));
  console.log("\nconfig.json rewritten; EventCenter targets:\n  root", A_ROOT, "\n  child", A_CHILD);

  // seed: call RootChain.deposit with 2 wei of attached value (chain is gasless)
  console.log("\n[seed] RootChain.deposit() value=0 @n" + (p + 3n).toString());
  const rootABI = JSON.parse(fs.readFileSync("/tmp/fin/RootChain.abi", "utf8"));
  const iface = new ethers.utils.Interface(rootABI);
  const unsigned = [hx(p + 3n), "0x01", "0x060000", A_ROOT, hx(0n), "0xd0e30db0"];  // deposit()
  const digest = ethers.utils.keccak256(ethers.utils.RLP.encode(unsigned));
  const sig2 = SK.signDigest(digest);
  const depRlp = ethers.utils.RLP.encode(unsigned.concat([hx(sig2.recoveryParam + 27), "0x" + sig2.r.slice(2), "0x" + sig2.s.slice(2)]));
  r = rpc({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [depRlp] });
  if (r.error) { console.log("  deposit send (expected either ok or insufficient-balance):", JSON.stringify(r.error).slice(0, 120)); process.exit(0); }
  const rcD = receipt(r.result);
  console.log("  deposit rc:", JSON.stringify(rcD && rcD.status), "block:", JSON.stringify(rcD && rcD.blockNumber), "logs:", rcD && (rcD.logs || []).length);
})();
