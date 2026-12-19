#!/usr/bin/env node
/**
 * Circle Smart Contract Platform (SCP) end-to-end deployment for the canonical
 * justitia contract set.
 *
 *   1. create/reuse a Circle developer-controlled wallet set + wallet on the test chain
 *   2. fund it from the Circle testnet faucet
 *   3. deploy JustitiaRight / CrossFundsPool / NftNest from the compiled bytecode
 *      (scpClient.deployContract, per references/deploy-bytecode.md)
 *   4. poll the wallets transaction state machine and the SCP contract status
 *   5. import every deployed contract so it can be queried and monitored
 *   6. query it read-only with scpClient.queryContract
 *   7. create event monitors for the emitted events
 *   8. optionally emit test events and read the resulting event logs back
 *
 * Environment:
 *   CIRCLE_API_KEY   Circle Developer API key, PREFIX:ID:SECRET (TEST_API_KEY:... for testnet)
 *   ENTITY_SECRET    registered 32-byte entity secret (hex). Falls back to .secrets/entity-secret
 *
 * Usage:
 *   node scp-deploy.mjs [--blockchain ETH-SEPOLIA] [--no-emit] [--wallet-set <name>]
 */
import fs from "node:fs";
import path from "node:path";
import { initiateSmartContractPlatformClient } from "@circle-fin/smart-contract-platform";
import { initiateDeveloperControlledWalletsClient } from "@circle-fin/developer-controlled-wallets";
import { CANONICAL_ARTIFACTS, loadArtifact } from "./lib/artifacts.mjs";
import {
  FEE_MEDIUM,
  errText,
  pollContract,
  pollTransaction,
  redactKey,
  sleep,
  uuid,
  waitForNativeBalance,
} from "./lib/scp.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const RESULT_FILE = path.join(ROOT, "results.json");

const argv = process.argv.slice(2);
function arg(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}
const hasFlag = (name) => argv.includes(`--${name}`);

const BLOCKCHAIN = arg("blockchain", "ETH-SEPOLIA");
const WALLET_SET_NAME = arg("wallet-set", "justitia-scp");
const EMIT_EVENTS = !hasFlag("no-emit");

const MAINNET_CHAINS = new Set(["ETH", "BASE", "ARB", "OP", "MATIC", "UNI", "AVAX", "ARC"]);
if (MAINNET_CHAINS.has(BLOCKCHAIN)) {
  console.error(`Refusing to target mainnet blockchain ${BLOCKCHAIN}. Use a -TESTNET/-SEPOLIA chain.`);
  process.exit(2);
}

function loadEnv() {
  const apiKey = process.env.CIRCLE_API_KEY;
  if (!apiKey) {
    throw new Error(
      "CIRCLE_API_KEY is not set. Export a Circle Developer API key: export CIRCLE_API_KEY='TEST_API_KEY:<id>:<secret>'",
    );
  }
  let entitySecret = process.env.ENTITY_SECRET;
  if (!entitySecret) {
    const fallback = path.join(ROOT, ".secrets", "entity-secret");
    if (fs.existsSync(fallback)) {
      entitySecret = fs.readFileSync(fallback, "utf8").trim();
      console.log(`Loaded ENTITY_SECRET from ${fallback}`);
    }
  }
  if (!entitySecret) {
    throw new Error(
      "ENTITY_SECRET is not set. Run `node register-entity-secret.mjs` first, or export ENTITY_SECRET=<64 hex chars>.",
    );
  }
  if (!/^[0-9a-fA-F]{64}$/.test(entitySecret)) {
    throw new Error("ENTITY_SECRET must be a 64-character hex string (32 bytes).");
  }
  return { apiKey, entitySecret };
}

const results = {
  blockchain: BLOCKCHAIN,
  startedAt: new Date().toISOString(),
  walletSet: null,
  wallet: null,
  faucet: null,
  deployments: [],
  imports: [],
  queries: [],
  monitors: [],
  writes: [],
  eventLogs: [],
  errors: [],
};

function recordError(scope, e) {
  const text = errText(e);
  results.errors.push({ scope, error: text });
  console.error(`[${scope}] ${text}`);
  return text;
}

async function main() {
  const { apiKey, entitySecret } = loadEnv();

  const scpClient = initiateSmartContractPlatformClient({ apiKey, entitySecret });
  const walletsClient = initiateDeveloperControlledWalletsClient({ apiKey, entitySecret });

  console.log(`Target chain: ${BLOCKCHAIN}`);
  console.log(`API key: ${redactKey(apiKey)}`);

  // ---------------------------------------------------------------- wallet set
  const wsList = await walletsClient.listWalletSets({});
  const wsItems = wsList.data?.walletSets ?? wsList.data?.walletSet ?? [];
  let walletSet = wsItems.find((w) => w.name === WALLET_SET_NAME);
  if (!walletSet) {
    const created = await walletsClient.createWalletSet({
      name: WALLET_SET_NAME,
      idempotencyKey: uuid(),
    });
    walletSet = created.data?.walletSet ?? created.data?.walletSets?.[0];
  }
  results.walletSet = { id: walletSet.id, name: walletSet.name };
  console.log(`Wallet set: ${walletSet.id} (${walletSet.name})`);

  // ------------------------------------------------------------------- wallet
  const wList = await walletsClient.listWallets({
    walletSetId: walletSet.id,
    blockchain: BLOCKCHAIN,
  });
  let wallet = (wList.data?.wallets ?? [])[0];
  if (!wallet) {
    const created = await walletsClient.createWallets({
      walletSetId: walletSet.id,
      blockchains: [BLOCKCHAIN],
      count: 1,
      idempotencyKey: uuid(),
    });
    wallet = (created.data?.wallets ?? [])[0];
  }
  if (!wallet?.id || !wallet?.address) throw new Error("Could not resolve a developer-controlled wallet");
  results.wallet = { id: wallet.id, address: wallet.address, blockchain: wallet.blockchain };
  console.log(`Wallet: ${wallet.id} @ ${wallet.address}`);

  // ------------------------------------------------------------------- faucet
  try {
    await walletsClient.requestTestnetTokens({
      address: wallet.address,
      blockchain: BLOCKCHAIN,
      native: true,
      usdc: true,
    });
    results.faucet = { requested: true, native: true, usdc: true };
  } catch (e) {
    results.faucet = { requested: false, error: recordError("faucet", e) };
  }
  const balances = await waitForNativeBalance(walletsClient, wallet.id);
  results.faucet.nativeBalance = balances.find((b) => b.token?.isNative)?.amount ?? "0";
  console.log(`Native balance after faucet: ${results.faucet.nativeBalance}`);

  // ------------------------------------------------------------------ deploys
  const artifacts = CANONICAL_ARTIFACTS.map(loadArtifact);
  for (const art of artifacts) {
    console.log(`\n=== deploying ${art.key} ===`);
    const ctorArgs =
      art.ctorArity === 0 ? [] : [wallet.address];
    if (art.ctorArity > 0 && !ctorArgs[0]) {
      throw new Error(`${art.key}: constructor needs an address argument`);
    }
    let deployRes;
    try {
      deployRes = await scpClient.deployContract({
        name: art.name,
        description: art.description,
        blockchain: BLOCKCHAIN,
        walletId: wallet.id,
        abiJson: JSON.stringify(art.abi),
        bytecode: art.bytecode,
        constructorParameters: ctorArgs,
        fee: FEE_MEDIUM,
        idempotencyKey: uuid(),
      });
    } catch (e) {
      recordError(`deploy:${art.key}`, e);
      results.deployments.push({ key: art.key, error: errText(e) });
      continue;
    }

    const contractId = deployRes.data?.contractId;
    const transactionId = deployRes.data?.transactionId;
    console.log(`  contractId=${contractId} transactionId=${transactionId}`);

    let tx = null;
    let contract = null;
    try {
      tx = await pollTransaction(walletsClient, transactionId);
      console.log(`  tx state: ${tx?.state}${tx?.txHash ? ` hash=${tx.txHash}` : ""}`);
    } catch (e) {
      recordError(`tx:${art.key}`, e);
    }
    try {
      contract = await pollContract(scpClient, contractId);
      console.log(`  contract status: ${contract?.status} address=${contract?.contractAddress}`);
    } catch (e) {
      recordError(`contract:${art.key}`, e);
    }

    results.deployments.push({
      key: art.key,
      contractId,
      transactionId,
      txState: tx?.state ?? null,
      txHash: tx?.txHash ?? contract?.transactionHash ?? null,
      contractStatus: contract?.status ?? null,
      contractAddress: contract?.contractAddress ?? null,
      deploymentErrorReason: contract?.deploymentErrorReason ?? null,
      deploymentErrorDetails: contract?.deploymentErrorDetails ?? null,
      error: contract?.status === "FAILED" ? "deployment failed" : null,
    });
  }

  const deployed = results.deployments.filter((d) => d.contractAddress);
  if (deployed.length === 0) {
    throw new Error("No contract reached COMPLETE status; stopping before import/query/monitor");
  }

  // ------------------------------------------------------------------- import
  for (const dep of deployed) {
    const art = artifacts.find((a) => a.key === dep.key);
    try {
      const imp = await scpClient.importContract({
        address: dep.contractAddress,
        blockchain: BLOCKCHAIN,
        name: art.name,
        description: art.description,
        idempotencyKey: uuid(),
      });
      const imported = imp.data?.contract ?? imp.data?.contracts?.[0];
      results.imports.push({
        key: dep.key,
        contractId: imported?.id ?? null,
        address: imported?.contractAddress ?? dep.contractAddress,
        status: imported?.status ?? null,
      });
      console.log(`\nimported ${dep.key}: contractId=${imported?.id}`);
    } catch (e) {
      const text = errText(e);
      if (text.includes("175004")) {
        const list = await scpClient.listContracts({ blockchain: BLOCKCHAIN });
        const found = (list.data?.contracts ?? []).find(
          (c) => (c.contractAddress ?? "").toLowerCase() === dep.contractAddress.toLowerCase(),
        );
        results.imports.push({
          key: dep.key,
          contractId: found?.id ?? null,
          address: dep.contractAddress,
          status: found?.status ?? null,
          note: "already imported (175004), reused existing contract id",
        });
        console.log(`\nalready imported ${dep.key}: contractId=${found?.id}`);
      } else {
        recordError(`import:${dep.key}`, e);
        results.imports.push({ key: dep.key, address: dep.contractAddress, error: text });
      }
    }
  }

  // -------------------------------------------------------------------- query
  const queries = buildQueries(deployed, artifacts, wallet);
  for (const q of queries) {
    const dep = deployed.find((d) => d.key === q.key);
    const art = artifacts.find((a) => a.key === q.key);
    try {
      const res = await scpClient.queryContract({
        address: dep.contractAddress,
        blockchain: BLOCKCHAIN,
        abiFunctionSignature: q.signature,
        abiParameters: q.params ?? [],
        abiJson: JSON.stringify(art.abi),
      });
      results.queries.push({
        key: q.key,
        signature: q.signature,
        outputValues: res.data?.outputValues ?? null,
        outputData: res.data?.outputData ?? null,
      });
      console.log(`  ${q.key}.${q.signature} -> ${JSON.stringify(res.data?.outputValues)}`);
    } catch (e) {
      recordError(`query:${q.key}.${q.signature}`, e);
      results.queries.push({ key: q.key, signature: q.signature, error: errText(e) });
    }
  }

  // ----------------------------------------------------------------- monitors
  for (const dep of deployed) {
    const art = artifacts.find((a) => a.key === dep.key);
    if (art.events.length === 0) {
      console.log(`\n${dep.key}: ABI declares no events, no monitors created`);
      results.monitors.push({ key: dep.key, note: "no events in ABI" });
      continue;
    }
    for (const sig of art.events) {
      try {
        const mon = await scpClient.createEventMonitor({
          blockchain: BLOCKCHAIN,
          contractAddress: dep.contractAddress,
          eventSignature: sig,
          idempotencyKey: uuid(),
        });
        const monitor = mon.data?.eventMonitor;
        results.monitors.push({
          key: dep.key,
          eventSignature: sig,
          monitorId: monitor?.id ?? null,
          isEnabled: monitor?.isEnabled ?? null,
        });
        console.log(`  monitor ${dep.key} ${sig} -> ${monitor?.id}`);
      } catch (e) {
        const text = errText(e);
        if (text.includes("175302")) {
          const list = await scpClient.listEventMonitors({
            blockchain: BLOCKCHAIN,
            contractAddress: dep.contractAddress,
            eventSignature: sig,
          });
          const found = (list.data?.eventMonitors ?? [])[0];
          results.monitors.push({ key: dep.key, eventSignature: sig, monitorId: found?.id ?? null, note: "already exists (175302)" });
          console.log(`  monitor ${dep.key} ${sig} -> ${found?.id} (existing)`);
        } else {
          recordError(`monitor:${dep.key}:${sig}`, e);
          results.monitors.push({ key: dep.key, eventSignature: sig, error: text });
        }
      }
    }
  }

  // ------------------------------------------------------- writes to emit events
  if (EMIT_EVENTS) {
    await emitEvents(walletsClient, deployed, wallet);
  }

  // ---------------------------------------------------------------- event logs
  for (const dep of deployed) {
    try {
      const res = await scpClient.listEventLogs({
        contractAddress: dep.contractAddress,
        blockchain: BLOCKCHAIN,
      });
      const logs = res.data?.eventLogs ?? [];
      results.eventLogs.push({
        key: dep.key,
        address: dep.contractAddress,
        count: logs.length,
        logs: logs.map((l) => ({
          id: l.id,
          eventSignature: l.eventSignature,
          txHash: l.txHash,
          blockHeight: l.blockHeight,
          topics: l.topics,
          data: l.data,
        })),
      });
      console.log(`\nevent logs for ${dep.key}: ${logs.length}`);
      for (const l of logs) {
        console.log(`  ${l.eventSignature} tx=${l.txHash} block=${l.blockHeight} topics=${JSON.stringify(l.topics)} data=${l.data}`);
      }
    } catch (e) {
      recordError(`eventLogs:${dep.key}`, e);
    }
  }

  results.finishedAt = new Date().toISOString();
  fs.writeFileSync(RESULT_FILE, JSON.stringify(results, null, 2));
  console.log(`\nResults written to ${RESULT_FILE}`);
}

function buildQueries(deployed, artifacts, wallet) {
  const w = wallet.address;
  const q = [];
  const has = (key) => deployed.some((d) => d.key === key);
  if (has("JustitiaRight")) {
    q.push(
      { key: "JustitiaRight", signature: "name()" },
      { key: "JustitiaRight", signature: "symbol()" },
      { key: "JustitiaRight", signature: "decimals()" },
      { key: "JustitiaRight", signature: "totalSupply()" },
      { key: "JustitiaRight", signature: "ratio()" },
      { key: "JustitiaRight", signature: "owner()" },
      { key: "JustitiaRight", signature: "getEth()" },
      { key: "JustitiaRight", signature: "getLockStatus()" },
      { key: "JustitiaRight", signature: "balanceOf(address)", params: [w] },
      { key: "JustitiaRight", signature: "residePledge(address)", params: [w] },
      { key: "JustitiaRight", signature: "getAccountLockStatus(address)", params: [w] },
      { key: "JustitiaRight", signature: "allowance(address,address)", params: [w, w] },
    );
  }
  if (has("CrossFundsPool")) {
    q.push(
      { key: "CrossFundsPool", signature: "isCrossAccount(address)", params: [w] },
      { key: "CrossFundsPool", signature: "safeAccount(address)", params: [w] },
      { key: "CrossFundsPool", signature: "funds(address)", params: [w] },
      { key: "CrossFundsPool", signature: "txnsInfo(address)", params: [w] },
    );
  }
  if (has("NftNest")) {
    q.push(
      { key: "NftNest", signature: "name()" },
      { key: "NftNest", signature: "symbol()" },
      { key: "NftNest", signature: "owner()" },
      { key: "NftNest", signature: "balanceOf(address)", params: [w] },
      { key: "NftNest", signature: "nestedCount(uint256)", params: ["1"] },
    );
  }
  return q;
}

async function emitEvents(walletsClient, deployed, wallet) {
  const self = wallet.address;
  const plans = [];

  const jr = deployed.find((d) => d.key === "JustitiaRight");
  if (jr) {
    // issueJR is public: emits IssueEvent(address,uint256)
    plans.push({
      key: "JustitiaRight",
      contractAddress: jr.contractAddress,
      signature: "issueJR(address,uint256)",
      params: [self, (10n ** 18n).toString()],
    });
    // ERC20 transfer -> Transfer event
    plans.push({
      key: "JustitiaRight",
      contractAddress: jr.contractAddress,
      signature: "transfer(address,uint256)",
      params: [self, "1"],
    });
    // ERC20 approve -> Approval event
    plans.push({
      key: "JustitiaRight",
      contractAddress: jr.contractAddress,
      signature: "approve(address,uint256)",
      params: [self, (5n ** 18n).toString()],
    });
  }

  const nft = deployed.find((d) => d.key === "NftNest");
  if (nft) {
    // ownership transfer -> OwnershipTransferred(address,address)
    plans.push({
      key: "NftNest",
      contractAddress: nft.contractAddress,
      signature: "transferOwnership(address)",
      params: [self],
    });
  }

  for (const plan of plans) {
    try {
      const res = await walletsClient.createContractExecutionTransaction({
        walletId: wallet.id,
        contractAddress: plan.contractAddress,
        abiFunctionSignature: plan.signature,
        abiParameters: plan.params,
        fee: FEE_MEDIUM,
        idempotencyKey: uuid(),
      });
      const txId = res.data?.id;
      const tx = await pollTransaction(walletsClient, txId);
      results.writes.push({
        key: plan.key,
        signature: plan.signature,
        transactionId: txId,
        state: tx?.state ?? null,
        txHash: tx?.txHash ?? null,
        error: tx?.error?.message ?? null,
      });
      console.log(`  write ${plan.key}.${plan.signature} -> ${tx?.state} ${tx?.txHash ?? ""}`);
    } catch (e) {
      recordError(`write:${plan.key}.${plan.signature}`, e);
      results.writes.push({ key: plan.key, signature: plan.signature, error: errText(e) });
    }
    await sleep(500);
  }
}

main().catch((e) => {
  console.error(`Fatal: ${errText(e)}`);
  results.finishedAt = new Date().toISOString();
  fs.writeFileSync(RESULT_FILE, JSON.stringify(results, null, 2));
  process.exit(1);
});
