#!/usr/bin/env node
/* sepolia_deploy2.mjs — clean Sepolia deployment of OUR app with per-step verification. */
import fs from "fs";
import { ethers } from "/root/web3/NFT-Toolbox/node_modules/ethers/lib/index.js";

const RPC = process.env.SEPOLIA_RPC || "https://sepolia.drpc.org";
const TYX5 = "0xf75a371476c5e6822adf2deef66ca473eecc52d2";
const TWSB = "0xe54b5010a1d1a1493000231e238ea69d895fe055";
const M = JSON.parse(fs.readFileSync("/root/finish/seed_accounts.json", "utf8"));
const provider = new ethers.providers.JsonRpcProvider(RPC);
const wallet = new ethers.Wallet(M.accounts[0].privateKey, provider);
const GP = { gasPrice: 3000000000n };
const art = (dir, n) => ({ abi: JSON.parse(fs.readFileSync(`${dir}/${n}.abi`, "utf8")), bin: fs.readFileSync(`${dir}/${n}.bin`, "utf8").trim() });
const jrArt = art("/tmp/sep", "JRErc20"), rmArt = art("/tmp/sep", "RouterMirror");
const v2Art = art("/tmp/v2out", "PigTraceV2"), gateArt = art("/tmp/gateout", "MergeGate");
const PROXY = "3d602d80600a3d3981f3363d3d373d3d3d363d73";
const out = { rpc: RPC, deployer: wallet.address, contracts: {}, txs: {}, checks: {} };

const step = async (label, p) => {
  const tx = await p;
  const r = await tx.wait();
  out.txs[label] = r.transactionHash;
  if (r.status !== 1) { console.log(`  ${label}: FAILED status ${r.status} gas ${r.gasUsed}`); throw new Error(label + " reverted"); }
  console.log(`  ${label}: ok  tx ${r.transactionHash}  gas ${r.gasUsed}`);
  return r;
};
const deploy = async (a, label, args = []) => {
  const f = new ethers.ContractFactory(a.abi, "0x" + a.bin, wallet);
  let c, dt, rec;
  for (let attempt = 0; attempt < 3; attempt++) {
    c = await f.deploy(...args, { ...GP, gasLimit: 14000000, nonce: await provider.getTransactionCount(wallet.address, "pending") });
    dt = c.deployTransaction || (typeof c.deployedTransaction === "function" ? await c.deployedTransaction() : null);
    rec = await dt.wait();
    if (rec.status === 1) break;
    console.log(`  ${label}: attempt ${attempt + 1} reverted, retrying`);
  }
  let code = "0x";
  for (let i = 0; i < 10; i++) {
    try { code = await provider.getCode(c.address, rec.blockNumber); } catch (e) { try { code = await provider.getCode(c.address); } catch (e2) { code = "0x"; } }
    if (code !== "0x") break;
    await new Promise((r) => setTimeout(r, 700));
  }
  if (code === "0x") throw new Error(label + " not deployed");
  out.contracts[label] = c.address; out.txs["deploy_" + label] = dt.hash;
  console.log(`  deploy ${label} -> ${c.address} (${(code.length - 2) / 2} B)`);
  return c;
};

console.log("deployer", wallet.address, "| ETH", ethers.utils.formatEther(await provider.getBalance(wallet.address)));
console.log("\n1) contracts");
const jr = await deploy(jrArt, "JRErc20");
const router = await deploy(rmArt, "RouterMirror");
const v2 = await deploy(v2Art, "PigTraceV2");
const v2p = (await step("deploy_v2Proxy", wallet.sendTransaction({ data: "0x" + PROXY + v2.address.slice(2) + "5af43d82803e903d91602b57fd5bf3", gasLimit: 500000, ...GP }))).contractAddress;
out.contracts.v2Proxy = v2p; console.log("  v2Proxy ->", v2p);
const gate = await deploy(gateArt, "MergeGate", [v2p, 200]);

console.log("\n2) pool holds the asset, approves our router");
const AMT = 1000000000n;
await step("mint", jr.mint(wallet.address, AMT * 2n, { gasLimit: 1000000, ...GP }));
await step("approve", jr.approve(router.address, ethers.constants.MaxUint256, { gasLimit: 500000, ...GP }));

console.log("\n3) our router pulls it to the two destinations");
const iRM = new ethers.utils.Interface(rmArt.abi);
for (const [name, dest] of [["TYX5", TYX5], ["TWSB", TWSB]]) {
  const data = iRM.encodeFunctionData("route", [128, 192, 256, dest, 1, jr.address, 1, wallet.address, 1, AMT]);
  await step("route_" + name, wallet.sendTransaction({ to: router.address, data, gasLimit: 1000000, ...GP }));
}
await step("setCaller", router.setCaller(wallet.address, { gasLimit: 500000, ...GP }));

console.log("\n4) nested NFT pack to the destinations + gate token");
const iV2 = new ethers.utils.Interface(v2Art.abi);
for (const id of [100, 101, 200]) {
  await step("creatPig_" + id, wallet.sendTransaction({ to: v2p, data: iV2.encodeFunctionData("creatPig", [3, 300, 7, 9, id]), gasLimit: 1500000, ...GP }));
}
for (const [id, to] of [[100, TYX5], [101, TWSB]]) {
  await step("transferPig_" + id, wallet.sendTransaction({ to: v2p, data: iV2.encodeFunctionData("transferPigInfo", [wallet.address, to, id, "gen", "seed", "sepolia", 1, 0]), gasLimit: 1500000, ...GP }));
}

console.log("\n5) gate: commitHash = its deploy tx, then mergeGate");
await step("setCommitHash", gate.setCommitHash(out.txs.deploy_MergeGate, { gasLimit: 500000, ...GP }));
await step("mergeGate", gate.mergeGate(ethers.utils.id("dev->main:merge"), { gasLimit: 500000, ...GP }));

console.log("\n6) verify (eth_call reads)");
const jrc = new ethers.Contract(jr.address, jrArt.abi, provider);
const rm = new ethers.Contract(router.address, rmArt.abi, provider);
const v2c = new ethers.Contract(v2p, v2Art.abi, provider);
const gc = new ethers.Contract(gate.address, gateArt.abi, provider);
out.checks = {
  jr_TYX5: (await jrc.balances(TYX5)).toString(),
  jr_TWSB: (await jrc.balances(TWSB)).toString(),
  jr_pool: (await jrc.balances(wallet.address)).toString(),
  pig100: await v2c.pigToOwner(100), pig101: await v2c.pigToOwner(101), pig200: await v2c.pigToOwner(200),
  routerOwner: await rm.owner(), routerAuthorised: await rm.authorised(), routerRouted: (await rm.routed()).toString(),
  gateCommitHash: await gc.commitHash(), gateLastMerger: await gc.lastMerger(),
  block: await provider.getBlockNumber(),
};
console.log(JSON.stringify(out.checks, null, 2));
fs.writeFileSync("/root/finish/sepolia_results.json", JSON.stringify(out, null, 2));
console.log("\n-> /root/finish/sepolia_results.json");
