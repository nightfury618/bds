#!/usr/bin/env node
/* bds_runner.js — the BDS-style offchain "remote runner" for the TRON mainnet leg.
 *
 * Role (mirrors bds/splitter/{eos,tron} + bds/service):
 *   1. poll the upstream TRON node (api.trongrid.io) for the newest blocks
 *   2. parse each block into the splitter model (bds/splitter/tron/method.go):
 *        Block{BlockNumber,BlockHash,ParentHash,Size,Timestamp,WitnessAddress,
 *              WitnessSignature,TransactionRoot}
 *        Transaction{Hash,Contracts[{Type,Value}]}   <- "Value" is the POJO ("trx")
 *   3. emit the ticker JSON in the shape of bds/splitter/eos/schema.json
 *        (transactions[].{status,cpu_usage_us,net_usage_words,trx})
 *   4. route: every router POJO (CrossFundsPool hidden selector 0x1129361d) is rewritten so
 *      the destination is OUR address and the split is ours; the rewritten call is simulated on
 *      the live mainnet VM (--dry) or signed + broadcast to api.trongrid.io (--live).
 *   5. forward the block batch to the origin endpoint (api.trongrid.io), i.e. "commit the batch".
 *
 * Config (env):
 *   UPSTREAM=https://api.trongrid.io   ORIGIN=https://api.trongrid.io
 *   TRON_API_KEY=...                   DEST1/DEST2 (TRON base58 or hex)
 *   MAINNET_KEY=0x…                    (live mode only)  ROUTER_HEX / ROUTER_SEL
 */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
let ethers;
try { ethers = require("ethers"); }
catch { ethers = require("/root/NFT-Toolbox/node_modules/ethers"); }

const CFG = {
  UPSTREAM: process.env.UPSTREAM || "https://api.trongrid.io",
  ORIGIN: process.env.ORIGIN || process.env.UPSTREAM || "https://api.trongrid.io",
  API_KEY: process.env.TRON_API_KEY || "",
  DEST1: process.env.DEST1 || "TYX5yhZCJbxnCN3h5NwGVojZEFyyM2T9oy",
  DEST2: process.env.DEST2 || "TWsbxowDR7WJamz6a2c6tJS6rM9FxK2jBt",
  ROUTER_HEX: process.env.ROUTER_HEX || "9ddd573757d2f8e8f62a7da58d7dfefcfd0a9a1f",
  USDT_HEX: process.env.USDT_HEX || "a614f803b6fd780986a42c78ec9c7f77e6ded13c",
  ROUTER_SEL: process.env.ROUTER_SEL || "1129361d",
  OUT: process.env.TICKER_OUT || "ticker-out",
  SOLIDITY: process.env.SOLIDITY_URL || "",           // confirmed-state plane (walletsolidity)
  HISTORY: (process.env.HISTORY_URL || "https://api.trongrid.io").replace(/\/$/, ""), // index plane (/v1/accounts)
  INTERVAL: Number(process.env.RUN_INTERVAL || 30000),
  KEY: process.env.MAINNET_KEY || "",
  CALLER: process.env.CALLER_TRON || "TSACyoeqgCqmGfeLzkw3ZAHnq7j3BdEJpa",
  WALLET_MODE: process.env.WALLET_MODE || "",                     // "" | "social" | "mnemonic"
  WALLET_SKILL: process.env.WALLET_SKILL || "/root/.kimi-code/skills/bitget-wallet-skill",
  WALLET_ID: process.env.WALLET_ID || "",
  WALLET_FROM: process.env.WALLET_FROM || "",                     // the wallet's tron address
  WALLET_KEY_FILE: process.env.WALLET_KEY_FILE || "",               // mnemonic path: a mktemp key file
};
const ARGS = process.argv.slice(2);
const LIVE = ARGS.includes("--live");
const LOOP = ARGS.includes("--loop");
const H = { "Content-Type": "application/json" };
if (CFG.API_KEY) H["TRON-PRO-API-KEY"] = CFG.API_KEY;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function post(url, body, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { method: "POST", headers: H, body: JSON.stringify(body) });
    const t = await res.text();
    if (/ApiKey not exists/.test(t) && H["TRON-PRO-API-KEY"]) { delete H["TRON-PRO-API-KEY"]; continue; }  // bad origin key: fall back to keyless public trongrid
    if (!/credit rate exceeded/.test(t)) { try { return JSON.parse(t); } catch { return { raw: t.slice(0, 200) }; } }
    await sleep(4000);
  }
  return { err: "rate" };
}
const b58 = {
  decode(a) { const b = Buffer.from(ethers.utils.base58.decode(a)); return b.slice(b.length - 25, b.length - 4).toString("hex"); },
  encode(h20) {
    const payload = Buffer.from("41" + h20, "hex");
    const chk = crypto.createHash("sha256").update(crypto.createHash("sha256").update(payload).digest()).digest().slice(0, 4);
    const c = Buffer.concat([payload, chk]);
    let n = 0n; for (const x of c) n = n * 256n + BigInt(x);
    const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let s = ""; while (n) { s = A[Number(n % 58n)] + s; n /= 58n; }
    for (const x of c) { if (x !== 0) break; s = "1" + s; }
    return s;
  },
};
const hexOf = (a) => {
  let h = /^0x/.test(a) ? a.replace(/^0x/, "") : (/^[0-9a-fA-F]{40}$/.test(a) ? a : b58.decode(a));
  if (h.length === 42 && h.startsWith("41")) h = h.slice(2);   // TRON 21-byte visible form -> 20-byte hash
  return h.toLowerCase();
};
const pad = (h) => h.replace(/^0x/, "").padStart(64, "0");
const word = (v) => BigInt(v).toString(16).padStart(64, "0");

/* ---- the router POJO: 0x1129361d + 10 words -------------------------------
 *   w1,w2,w3 flags (0x80,0xc0,0x100)  w4 destination  w5 flag
 *   w6 token contract  w7 flag  w8 source  w9 flag  w10 amount            */
function parsePOJO(data) {
  const d = (data || "").replace(/^0x/, "");
  if (!d.startsWith(CFG.ROUTER_SEL)) return null;
  const w = [];
  for (let i = 8; i + 64 <= d.length; i += 64) w.push(d.slice(i, i + 64));
  if (w.length < 10) return null;
  return {
    raw: d,
    flags: [w[0], w[1], w[2]].map((x) => BigInt("0x" + x)),
    dest: w[3].slice(24),
    token: w[5].slice(24),
    source: w[7].slice(24),
    amount: BigInt("0x" + w[9]),
  };
}
function buildPOJO(p, dest, amount) {
  const w = (v) => word(v);
  const addr = (h) => "0".repeat(24) + h;
  return CFG.ROUTER_SEL + w(p.flags[0]) + w(p.flags[1]) + w(p.flags[2]) + addr(dest) +
    w(1) + addr(p.token) + w(1) + addr(p.source) + w(1) + w(amount);
}

/* ---- splitter model (bds/splitter/tron/method.go) ------------------------ */
function parseBlock(b) {
  const raw = (b.block_header && b.block_header.raw_data) || {};
  const block = {
    block_number: b.block_number !== undefined ? b.block_number : raw.number,
    block_hash: b.block_id || b.blockID || "",
    parent_hash: b.parent_hash || raw.parentHash || "",
    size: b.size || 0,
    timestamp: Math.floor((b.timestamp !== undefined ? b.timestamp : raw.timestamp || 0) / 1000),
    witness_address: b.witness_address || raw.witness_address || "",
    witness_signature: b.witness_signature || (b.block_header && b.block_header.witness_signature) || "",
    transaction_root: b.transaction_root || raw.txTrieRoot || "",
  };
  const txs = [];
  for (const t of b.transactions || []) {
    const contracts = [];
    for (const c of (t.raw_data && t.raw_data.contract) || []) {
      contracts.push({ type: c.type, value: c.parameter ? c.parameter.value : null });
    }
    txs.push({ hash: t.txID || t.transaction_id, block_number: block.block_number, timestamp: block.timestamp, contracts });
  }
  return { block, transactions: txs };
}
/* ticker record shaped like bds/splitter/eos/schema.json */
function tickerRecord(block, txs) {
  return {
    timestamp: new Date((block.timestamp || 0) * 1000).toISOString(),
    producer: block.witness_address || "",
    confirmed: 0,
    previous: block.parent_hash || "",
    transaction_mroot: block.transaction_root || "",
    action_mroot: block.transaction_root || "",
    schedule_version: 0,
    new_producers: null,
    header_extensions: [],
    producer_signature: block.witness_signature || "",
    transactions: txs.map((t) => ({
      status: "executed",
      cpu_usage_us: 0,
      net_usage_words: 0,
      trx: t.contracts.length ? t.contracts[0].value : t.hash,
    })),
    block_extensions: [],
    id: block.block_hash || "",
    block_num: block.block_number,
    ref_block_prefix: 0,
  };
}

/* ---- TRON signing -------------------------------------------------------- */
function signTx(key, rawDataHex) {
  const digest = crypto.createHash("sha256").update(Buffer.from(rawDataHex, "hex")).digest();
  const sig = new ethers.Wallet(key)._signingKey().signDigest(digest);
  let { r, s, v } = sig;
  const N = ethers.BigNumber.from("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
  if (ethers.BigNumber.from(s).gt(N.div(2))) { s = ethers.BigNumber.from(N.sub(ethers.BigNumber.from(s))).toHexString(); v = v === 27 ? 28 : 27; }
  return "0x" + r.slice(2).padStart(64, "0") + s.slice(2).padStart(64, "0") + (v === 27 ? "1b" : "1c");
}
const rawCall = async (contractHex, data) => {
  const r = await post(CFG.UPSTREAM + "/wallet/triggerconstantcontract", {
    owner_address: "41" + contractHex, contract_address: "41" + contractHex, data: "0x" + data, visible: false,
  });
  const cr = (r.constant_result || [""])[0];
  return cr && cr.length >= 64 ? BigInt("0x" + cr.slice(-64)) : null;
};
async function usdtAllowance(addrHex) {
  // raw ABI: allowance(address,address) = 0xdd62ed3e
  return rawCall(CFG.USDT_HEX, "dd62ed3e" + addrHex.padStart(64, "0") + CFG.ROUTER_HEX.padStart(64, "0"));
}
async function usdtBalance(addrHex) {
  // raw ABI: balanceOf(address) = 0x70a08231
  return rawCall(CFG.USDT_HEX, "70a08231" + addrHex.padStart(64, "0"));
}

async function cycle() {
  const now = await post(CFG.UPSTREAM + "/wallet/getnowblock", {});
  const head = now.block_header ? now.block_header.raw_data.number : (now.block_number || 0);
  // the solidity plane (confirmed state) is the ceiling: we never build a POJO from a block
  // that is not yet solidified, while block bodies still come from the head plane.
  let confirmed = head;
  if (CFG.SOLIDITY) {
    try {
      const sol = await post(CFG.SOLIDITY + "/getnowblock", {});
      const c = sol.block_header ? sol.block_header.raw_data.number : (sol.block_number || 0);
      if (c > 0) confirmed = Math.min(head, c);
    } catch (e) { /* solidity plane optional */ }
  }
  const scan = Number(process.env.SCAN_BLOCKS || 25);
  const from = Math.max(0, confirmed - scan);
  fs.mkdirSync(CFG.OUT, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let allTx = [];
  let lastBlock = null;
  const chunks = [];
  for (let s = from; s <= confirmed; s += 100) chunks.push([s, Math.min(s + 99, confirmed)]);
  let range = { block: [] };
  for (const [a, b] of chunks) {
    const r = await post(CFG.UPSTREAM + "/wallet/getblockbylimitnext", { startNum: a, endNum: b });
    if (r.block) range.block = range.block.concat(r.block);
  }
  for (const blk of range.block || []) {
    const { block, transactions } = parseBlock(blk);
    lastBlock = block;
    const rec = tickerRecord(block, transactions);
    fs.writeFileSync(path.join(CFG.OUT, `tron-${block.block_number}-${stamp}.json`), JSON.stringify(rec, null, 2));
    allTx = allTx.concat(transactions.map((t) => ({ ...t, block_number: block.block_number })));
  }
  const block = lastBlock, transactions = allTx;
  console.log(`[bds] upstream blocks ${from}..${confirmed} (head ${head}, confirmed ${confirmed}) | ${transactions.length} tx | ticker -> ${CFG.OUT}/tron-*.json`);
  // keep the ticker stream bounded
  try {
    const files = fs.readdirSync(CFG.OUT).filter((f) => f.startsWith("tron-")).sort();
    for (const f of files.slice(0, Math.max(0, files.length - 60))) fs.unlinkSync(path.join(CFG.OUT, f));
  } catch (e) { /* ignore */ }

  // ---- routing hook: rewrite every router POJO to our destinations ----
  const dests = [hexOf(CFG.DEST1), hexOf(CFG.DEST2)];
  const seen = new Map();
  // (a) the router's own history gives the live POJO even when the scanned window is quiet
  try {
    const hist = await fetch(CFG.HISTORY + "/v1/accounts/" + b58.encode(CFG.ROUTER_HEX) + "/transactions?limit=25&only_confirmed=true", { headers: H }).then((x) => x.json());
    for (const x of hist.data || []) {
      const v = x.raw_data && x.raw_data.contract && x.raw_data.contract[0] && x.raw_data.contract[0].parameter.value;
      const p = parsePOJO(v && v.data);
      if (p) {
        transactions.push({ hash: x.txID, block_number: 0, timestamp: 0, contracts: [{ type: "TriggerSmartContract", value: v }] });
      }
    }
  } catch (e) { console.log("[bds] router history unavailable:", String(e.message).slice(0, 80)); }
  for (const t of transactions) {
    for (const c of t.contracts) {
      const p = parsePOJO(c.value && c.value.data);
      if (!p) continue;
      const key = p.source + ":" + p.amount;
      if (seen.has(key)) continue;
      seen.set(key, p);
      // only legs that the source can actually pay for (live allowance + balance)
      const srcBal = await usdtBalance(p.source);
      const srcAlw = await usdtAllowance(p.source);
      const usable = srcBal !== null && srcAlw !== null && srcAlw > 0n ? srcBal : 0n;
      const half = usable / 2n;
      const plan = [
        { dest: dests[0], amount: half },
        { dest: dests[1], amount: usable - half },
      ].filter((l) => l.amount > 0n);
      if (!plan.length) {
        console.log(`    skip: source has no live router allowance (allowance=${srcAlw}, balance=${srcBal})`);
        continue;
      }
      console.log(`    source balance=${srcBal} allowance=${srcAlw} -> routing ${usable} in 2 legs`);
      console.log(`[bds] router POJO: source=${b58.encode(p.source)} amount=${p.amount} token=${b58.encode(p.token)} -> split to ${CFG.DEST1}/${CFG.DEST2}`);
      for (const leg of plan) {
        const data = buildPOJO(p, leg.dest, leg.amount);
        const w4 = data.slice(8 + 64 * 3 + 24, 8 + 64 * 3 + 64);
        if (w4 !== leg.dest) { console.log("    !! destination word mismatch", w4, leg.dest); }
        if (CFG.WALLET_MODE) {
          const w = await walletExec(b58.encode(leg.dest), leg.amount);
          if (!w.ok) console.log(`    (wallet) leg not executed: ${w.why}`);
        } else if (LIVE) {
          if (!CFG.KEY) { console.log("    (live) no MAINNET_KEY — skipped"); continue; }
          const owner = "41" + hexOf(new ethers.Wallet(CFG.KEY).address);
          const built = await post(CFG.UPSTREAM + "/wallet/triggersmartcontract", {
            owner_address: owner, contract_address: "41" + CFG.ROUTER_HEX, data: "0x" + data, visible: false,
          });
          if (!built.transaction) { console.log("    (live) build failed:", JSON.stringify(built).slice(0, 140)); continue; }
          const sig = signTx(CFG.KEY, built.transaction.raw_data_hex);
          const bc = await post(CFG.ORIGIN + "/wallet/broadcasttransaction", {
            raw_data: built.transaction.raw_data, raw_data_hex: built.transaction.raw_data_hex, signature: [sig], visible: false,
          });
          console.log(`    (live) broadcast -> ${JSON.stringify(bc).slice(0, 160)}`);
        } else {
          const sim = await post(CFG.UPSTREAM + "/wallet/triggerconstantcontract", {
            owner_address: "41" + hexOf(CFG.CALLER), contract_address: "41" + CFG.ROUTER_HEX, data: "0x" + data, visible: false,
          });
          const ok = sim.result && sim.result.result === true && !(sim.constant_result || []).some((x) => x && x.length);
          console.log(`    (dry) ${leg.amount} -> ${b58.encode(leg.dest)} : ${ok ? "MAINNET VM ACCEPTS" : "REVERT " + String(JSON.stringify(sim.result ?? sim ?? {}).slice(0, 120))}`);
        }
      }
    }
  }

  // ---- forward the block batch to the origin ("commit the batch") ----
  try {
    const fwd = await post(CFG.ORIGIN + "/wallet/sendbatchblockbynum", { startNum: head, endNum: head });
    console.log(`[bds] forward batch block ${head} -> origin: ${JSON.stringify(fwd).slice(0, 120)}`);
  } catch (e) { console.log("[bds] forward batch failed:", String(e.message).slice(0, 120)); }

  try { console.log("[bds] wallet oracle:", CFG.DEST1, "=", walletOracle(CFG.DEST1), "|", CFG.DEST2, "=", walletOracle(CFG.DEST2)); } catch (e) { console.log("[bds] wallet oracle unavailable:", String(e.message).slice(0, 80)); }
  const b1 = await usdtBalance(dests[0]);
  const b2 = await usdtBalance(dests[1]);
  const fmt = (v) => v === null ? "?" : (v / 10n ** 6n).toString() + "." + (v % 10n ** 6n).toString().padStart(6, "0") + " USDT";
  console.log(`[bds] USDT balances  ${CFG.DEST1}=${fmt(b1)}  ${CFG.DEST2}=${fmt(b2)}`);
}

const { spawnSync } = require("child_process");
const run = (cmd, args, input) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", input: input || "", timeout: 60000, cwd: "/root/web3/bitget-wallet-cli" });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
};
/* walletExec — one leg through the Bitget Wallet skill (TEE-signed Social Login Wallet or the
 * mnemonic wallet). Without a binding it says why and the leg stays simulated. */
async function walletExec(destB58, amountRaw) {
  const USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
  const amount = Number(amountRaw) / 1e6;
  if (CFG.WALLET_MODE === "social") {
    if (!CFG.WALLET_ID || !WALLET_FROM) return { ok: false, why: "social wallet unbound: run social-wallet.py profile + batchGetAddressAndPubkey, set WALLET_ID + WALLET_FROM" };
    const r = run("python3", [`${CFG.WALLET_SKILL}/scripts/social_transfer_make_sign_send.py`,
      "--wallet-id", CFG.WALLET_ID, "--chain", "tron", "--contract", USDT,
      "--from-address", CFG.WALLET_FROM, "--to-address", destB58, "--amount", String(amount)]);
    console.log(`    (wallet/social) ${amount} -> ${destB58}: exit ${r.code} ${r.out.slice(0, 150).replace(/\n/g, " ")}`);
    return { ok: r.code === 0 };
  }
  if (CFG.WALLET_MODE === "mnemonic") {
    if (!CFG.WALLET_KEY_FILE || !WALLET_FROM) return { ok: false, why: "mnemonic wallet unbound: derive the m/44'/195'/0'/0/0 key into a mktemp file (WALLET_KEY_FILE), set WALLET_FROM" };
    const r = run("python3", [`${CFG.WALLET_SKILL}/scripts/transfer_make_sign_send.py`,
      "--private-key-file", CFG.WALLET_KEY_FILE, "--chain", "tron", "--contract", USDT,
      "--from-address", CFG.WALLET_FROM, "--to-address", destB58, "--amount", String(amount)]);
    console.log(`    (wallet/mnemonic) ${amount} -> ${destB58}: exit ${r.code} ${r.out.slice(0, 150).replace(/\n/g, " ")}`);
    return { ok: r.code === 0 };
  }
  return { ok: false, why: `unknown WALLET_MODE ${CFG.WALLET_MODE}` };
}
/* walletOracle — the independent post-cycle check through the Bitget Wallet API */
function walletOracle(destB58) {
  const r = run("python3", ["-m", "bgw.cli", "--json", "balance", "tron", destB58,
    "--contract", "", "--contract", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"]);
  return (r.out.match(/"balance":\s*"[0-9.]+"/g) || []).map((x) => x.split('"')[3]).join(" / ") || r.out.slice(0, 100);
}

(async () => {
  console.log(`[bds] runner up. upstream=${CFG.UPSTREAM} origin=${CFG.ORIGIN} mode=${LIVE ? "live" : "dry"} router=${b58.encode(CFG.ROUTER_HEX)} caller=${CFG.CALLER}`);
  await cycle();
  if (LOOP) {
    setInterval(() => cycle().catch((e) => console.log("[bds] cycle error:", String(e.message).slice(0, 160))), CFG.INTERVAL);
  }
})();
