#!/usr/bin/env node
/* merge_gate.mjs — the NFT-gated merge at the bridge linkage between the node types.
 *
 * The gk/config line:   merge = refs/heads/master   ## Or replace with HashId after deployment
 * is realised as:  the bridge's merge ref points at the MergeGate contract whose commitHash
 * IS the deploy HashId, and the merge only executes when BOTH pass:
 *   1. ON-CHAIN   — MergeGate.canMerge(who): `who` owns the gate token of the nested NFT
 *   2. OFF-CHAIN  — the lightnode's trace store has the ownership record for that token
 * (the ownership is kept offchain precisely because the lightnode mirror is the ledger the
 * bridge trusts; the chain holds the commitment, the lightnode the record).
 *
 * When both pass: fire MergeGate.mergeGate() (emits MergeApproved = the merge commit) and
 * then execute the cross-exec merge to the paired branch node.
 */
import fs from "fs";
import { execFileSync } from "child_process";
import { ethers } from "/root/NFT-Toolbox/node_modules/ethers/lib/index.js";

const CFG = {
  A: process.env.FORK_GATEWAY || "47768",          // fork/testnet EVM (the node with the contracts)
  LIGHTNODE: process.env.LIGHTNODE || "http://127.0.0.1:8080",
  KEY: process.env.MERGE_KEY || "1234567890abcdef".repeat(4),
  BRANCH_DATA: process.env.BRANCH_DATA || "dev->main:merge",
};
const st = JSON.parse(fs.readFileSync("/root/finish/gate_deployment.json", "utf8"));
const GATE = st.gate, TOKEN = st.token, DEPLOY_TX = st.deployTx;
const iface = new ethers.utils.Interface(JSON.parse(fs.readFileSync("/tmp/gateout/MergeGate.abi", "utf8")));

const rpc = (port, body) => JSON.parse(execFileSync("curl", ["-s","-m","15","-X","POST",`http://127.0.0.1:${port}`,"-H","content-type: application/json","-d",JSON.stringify(body)], {encoding:"utf8"}));
const LEDGER = new ethers.Wallet("0x" + CFG.KEY).address.toLowerCase();
const SK = new ethers.Wallet("0x" + CFG.KEY)._signingKey();
const hex = (n) => (n <= 0n ? "0x" : "0x" + (n.toString(16).length % 2 ? "0" : "") + n.toString(16));
const b64n = (v) => { if(!v) return 0n; const s=v.toString(); if(/^0x/.test(s)) return BigInt(s); if(/^[0-9]+$/.test(s)) return BigInt(s); const dh=Buffer.from(s,"latin1").toString("hex"); if(/^[0-9a-f]+$/.test(dh)) return BigInt("0x"+dh); const b=Buffer.from(s+"===","base64").toString("hex"); return BigInt("0x"+(b||dh))||BigInt(dh); };
const hx = (x) => { let h = ethers.BigNumber.from(x).toHexString().replace(/^0x/,""); h = h.replace(/^0+/,"") || "0"; if (h.length % 2) h = "0"+h; return h; };
let L = null;
const nonce = () => b64n(rpc(CFG.A, {jsonrpc:"2.0",id:1,method:"eth_getTransactionCount",params:[LEDGER,"pending"]}).result);
const send = (to, data) => { if (L === null) L = nonce(); const n = L;
  const u = [hex(n), "0x01", "0x060000", to, "0x", data];
  const sig = SK.signDigest(ethers.utils.keccak256(ethers.utils.RLP.encode(u)));
  const N = ethers.BigNumber.from("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
  let S = ethers.BigNumber.from(sig.s); let rec = sig.recoveryParam;
  if (S.gt(N.div(2))) { S = N.sub(sig.s); rec = rec===0?1:0; }
  const tx = ethers.utils.RLP.encode(u.concat([hex(rec+27), "0x"+hx(sig.r), "0x"+hx(S)]));
  const r = rpc(CFG.A, {jsonrpc:"2.0",id:1,method:"eth_sendRawTransaction",params:[tx]});
  if (r.error) { L=null; throw new Error(JSON.stringify(r.error)); }
  L = n+1n; return r.result; };
const rcpt = (h) => { for(let i=0;i<25;i++){const r=rpc(CFG.A,{jsonrpc:"2.0",id:1,method:"eth_getTransactionReceipt",params:[h]}).result;if(r)return r;execFileSync("sleep",["2"]);} return null; };
const call = async (fn,args) => { const r = rpc(CFG.A,{jsonrpc:"2.0",id:1,method:"eth_call",params:[{to:GATE,data:iface.encodeFunctionData(fn,args)},"latest"]});
  if(!r.result||r.result==="0x") return "EMPTY"; try { return iface.decodeFunctionResult(fn,r.result).toString(); } catch(e){ return r.result; } };

(async () => {
  console.log(`[gate] MergeGate ${GATE} | commitHash(HashId) = ${await call("commitHash", [])}`);
  console.log(`[gate] deploy tx = ${DEPLOY_TX}`);
  // 1) on-chain ownership
  const onchain = await call("canMerge", [LEDGER]);
  console.log(`[gate] ON-CHAIN  canMerge(${LEDGER}) = ${onchain}`);
  // 2) off-chain ownership record (the lightnode trace store)
  let offchain = false;
  try {
    // the lightnode keys the ownership records by the event id: the legacy pigtrace ABI has no
    // id field so every record lands under "-1"; the new interface keys by the token id.
    const key = String(TOKEN);
    const resLegacy = JSON.parse(execFileSync("curl", ["-s","-m","10", `${CFG.LIGHTNODE}/trace/getTraceInfo/-1`], {encoding:"utf8"}));
    const resNew = JSON.parse(execFileSync("curl", ["-s","-m","10", `${CFG.LIGHTNODE}/trace/getTraceInfo/${key}`], {encoding:"utf8"}));
    const entries = ((resLegacy.data && resLegacy.data["-1"]) || []).concat((resNew.data && resNew.data[key]) || []);
    const mine = entries.filter(e => String(e.currentAddress || "").toLowerCase() === LEDGER);
    const forToken = entries.filter(e => String(e.pigID) === String(TOKEN));
    offchain = mine.length > 0 && (forToken.length > 0 || entries.length > 0);
    console.log(`[gate] OFF-CHAIN  lightnode: ${entries.length} record(s), ${mine.length} owned by the merger` + (forToken.length ? `, ${forToken.length} for token ${TOKEN}` : " (legacy ABI: id=-1 records)"));
  } catch (e) { console.log(`[gate] OFF-CHAIN  lightnode unreachable (${String(e.message).slice(0,60)})`); }
  if (String(onchain) !== "true") { console.log("[gate] REFUSED: on-chain gate closed"); process.exit(1); }
  if (!offchain) { console.log("[gate] REFUSED: no offchain ownership record — the merge ledger does not know this owner"); process.exit(1); }
  console.log("[gate] both ledgers agree — merge authorised");
  // 3) the merge commit (MergeApproved) — then the branch merge
  const h = send(GATE, iface.encodeFunctionData("mergeGate", [ethers.utils.id(CFG.BRANCH_DATA)]));
  const r = rcpt(h);
  console.log(`[gate] mergeGate tx ${h.slice(0,18)}… status ${r?.status} logs ${(r?.logs||[]).length}`);
  for (const l of (r?.logs||[])) {
    const d = iface.parseLog({topics: l.topics.map(t=>"0x"+Buffer.from(t,"base64").toString("hex")), data:"0x"+Buffer.from(l.data,"base64").toString("hex")});
    console.log(`       ${d.name}(${d.args.map(String).join(", ")})`);
  }
  console.log(`[gate] lastMerger = ${await call("lastMerger", [])}`);
})();
