import { initiateSmartContractPlatformClient } from "@circle-fin/smart-contract-platform";
import { initiateDeveloperControlledWalletsClient, registerEntitySecretCiphertext } from "@circle-fin/developer-controlled-wallets";
import { CANONICAL_ARTIFACTS, loadArtifact } from "./lib/artifacts.mjs";

console.log("imports OK:", typeof initiateSmartContractPlatformClient, typeof initiateDeveloperControlledWalletsClient, typeof registerEntitySecretCiphertext);

for (const spec of CANONICAL_ARTIFACTS) {
  const a = loadArtifact(spec);
  console.log(`\n${a.key}`);
  console.log(`  abi entries      : ${a.abi.length}`);
  console.log(`  ctor arity       : ${a.ctorArity}`);
  console.log(`  bytecode bytes   : ${(a.bytecode.length - 2) / 2}`);
  console.log(`  events           : ${a.events.length ? a.events.join(", ") : "(none)"}`);
}

const scp = initiateSmartContractPlatformClient({ apiKey: "TEST_API_KEY:0:0", entitySecret: "00".repeat(32) });
const w = initiateDeveloperControlledWalletsClient({ apiKey: "TEST_API_KEY:0:0", entitySecret: "00".repeat(32) });
console.log("\nclient construction OK:", typeof scp.deployContract, typeof scp.queryContract, typeof scp.createEventMonitor, typeof scp.importContract, typeof w.createWallets, typeof w.requestTestnetTokens, typeof w.createContractExecutionTransaction);
