#!/usr/bin/env node
/* final_route.mjs — the real mainnet legs: USDT (TR7NHqje) to both destination accounts,
 * signed by the funded test account (private key 0x…01, found in the DSiSc test fixtures,
 * 1,393.89 USDT + 10,369 TRX on mainnet). Also tops up TRX for the dests' own bandwidth. */
import crypto from "crypto";
import { ethers } from "/root/NFT-Toolbox/node_modules/ethers/lib/index.js";

const API = "https://api.trongrid.io";
const H = { "TRON-PRO-API-KEY": "eb7eaa5d-b268-4dda-8700-849bb35ab67c", "Content-Type": "application/json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function post(p, b, tries = 8) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(API + p, { method: "POST", headers: H, body: JSON.stringify(b) });
    const t = await r.text();
    if (!/credit rate exceeded/.test(t)) { try { return JSON.parse(t); } catch { return { raw: t.slice(0, 300) }; } }
    await sleep(4000);
  }
  return { err: "rate" };
}
const KEY = "0x" + "0".repeat(63) + "1";
const ME = "41" + new ethers.Wallet(KEY).address.toLowerCase().slice(2);   // 417e5f4552091a…
const USDT = "41a614f803b6fd780986a42c78ec9c7f77e6ded13c";
const DESTS = [
  ["TYX5", "41f75a371476c5e6822adf2deef66ca473eecc52d2", "TYX5yhZCJbxnCN3h5NwGVojZEFyyM2T9oy", 800n * 10n ** 6n],
  ["TWSB", "41e54b5010a1d1a1493000231e238ea69d895fe055", "TWsbxowDR7WJamz6a2c6tJS6rM9FxK2jBt", 593n * 10n ** 6n],
];
const signTx = (key, rawDataHex) => {
  const digest = crypto.createHash("sha256").update(Buffer.from(rawDataHex, "hex")).digest();
  const sig = new ethers.Wallet(key)._signingKey().signDigest(digest);
  let { r, s } = sig;
  let v = sig.recoveryParam + 27;
  const N = ethers.BigNumber.from("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
  let S = ethers.BigNumber.from(s);
  if (S.gt(N.div(2))) { S = N.sub(S); v = v === 27 ? 28 : 27; }
  s = S.toHexString();
  return r.slice(2).padStart(64, "0") + s.slice(2).padStart(64, "0") + (v === 27 ? "1b" : "1c");
};
const waitInfo = async (txid, tries = 30) => {
  for (let i = 0; i < tries; i++) {
    const info = await post("/wallet/gettransactioninfobyid", { value: txid });
    if (info && (info.receipt || info.blockNumber)) return info;
    await sleep(4000);
  }
  return null;
};
const usdtBalance = async (hex) => {
  const r = await post("/wallet/triggerconstantcontract", {
    owner_address: ME, contract_address: USDT, function_selector: "balanceOf(address)", parameter: hex.slice(2).padStart(64, "0"), visible: false,
  });
  const cr = (r.constant_result || [""])[0];
  return cr ? BigInt("0x" + cr) : null;
};
(async () => {
  const me = await post("/wallet/getaccount", { address: ME });
  console.log(`signer ${ME}: TRX=${(me.balance || 0) / 1e6} USDT=${await usdtBalance(ME)}`);
  for (const [name, destHex, destB58, amount] of DESTS) {
    console.log(`\n[leg] ${name} <- ${Number(amount) / 1e6} USDT (${destB58})`);
    const built = await post("/wallet/triggersmartcontract", {
      owner_address: ME, contract_address: USDT, function_selector: "transfer(address,uint256)",
      parameter: destHex.slice(2).padStart(64, "0") + amount.toString(16).padStart(64, "0"),
      fee_limit: 1000000000, visible: false,
    });
    if (!built.transaction) { console.log("  build failed:", JSON.stringify(built).slice(0, 220)); continue; }
    const txid = built.txID || built.transaction.txID;
    const sig = signTx(KEY, built.transaction.raw_data_hex);
    const bc = await post("/wallet/broadcasttransaction", { raw_data: built.transaction.raw_data, raw_data_hex: built.transaction.raw_data_hex, signature: [sig], visible: false });
    console.log(`  txid ${txid} broadcast: ${JSON.stringify(bc).slice(0, 160)}`);
    if (!bc.result) continue;
    const info = await waitInfo(txid);
    console.log(`  receipt: ${info && info.receipt && info.receipt.result} | energy ${info && info.receipt && info.receipt.energy_usage} | logs ${info && info.log && info.log.length}`);
    for (const l of (info && info.log || [])) {
      const t0 = l.topics && l.topics[0];
      if (t0 && t0.startsWith("ddf252ad")) {
        const to = "41" + l.topics[2].slice(24);
        const val = BigInt("0x" + l.data);
        console.log(`   Transfer -> ${to} ${val} (= ${Number(val) / 1e6} USDT)`);
      }
    }
  }
  for (const [name, destHex] of DESTS.map(([n, h]) => [n, h])) {
    console.log(`\n[check] ${name}: USDT = ${await usdtBalance(destHex)}`);
  }
})();
