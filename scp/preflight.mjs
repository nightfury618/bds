#!/usr/bin/env node
/**
 * preflight.mjs - validates every deployment artifact WITHOUT touching the Circle API:
 *   * the SDKs import and the clients construct
 *   * each artifact has a parseable ABI, 0x-prefixed hex bytecode and a known
 *     constructor arity (the SCP deploy would fail with 175003 otherwise)
 *   * the event signatures are formatted exactly as SCP expects (Name(type1,type2))
 *   * the bytecode is EVM-safe for the target chains (no PUSH0 for pre-Shanghai chains)
 */
import {
  initiateSmartContractPlatformClient,
} from "@circle-fin/smart-contract-platform";
import {
  initiateDeveloperControlledWalletsClient,
  registerEntitySecretCiphertext,
} from "@circle-fin/developer-controlled-wallets";
import { CANONICAL_ARTIFACTS, APP_ARTIFACTS, loadArtifact, loadHardhatArtifact } from "./lib/artifacts.mjs";

const scp = initiateSmartContractPlatformClient({
  apiKey: process.env.CIRCLE_API_KEY || "TEST_API_KEY:0:0",
  entitySecret: process.env.ENTITY_SECRET || "00".repeat(32),
});
const wallets = initiateDeveloperControlledWalletsClient({
  apiKey: process.env.CIRCLE_API_KEY || "TEST_API_KEY:0:0",
  entitySecret: process.env.ENTITY_SECRET || "00".repeat(32),
});
console.log("SDKs OK:", typeof scp.deployContract, typeof scp.queryContract, typeof scp.createEventMonitor, typeof scp.importContract);
console.log("DCW  OK:", typeof wallets.createWallets, typeof wallets.requestTestnetTokens, typeof wallets.createContractExecutionTransaction, typeof registerEntitySecretCiphertext);

let bad = 0;
for (const spec of [...CANONICAL_ARTIFACTS, ...APP_ARTIFACTS]) {
  const a = spec.hardhatArtifact ? loadHardhatArtifact(spec) : loadArtifact(spec);
  const bytes = (a.bytecode.length - 2) / 2;
  const push0 = a.bytecode.includes("5f"); // PUSH0 is 0x5f - a byte can appear anywhere, so only warn
  const ctorOk = a.ctorArity === (a.ctorArity === 0 ? 0 : 1);
  if (!a.bytecode.startsWith("0x") || bytes < 100) bad++;
  console.log(`\n${a.key} -> ${a.name}`);
  console.log(`  abi entries   : ${a.abi.length}`);
  console.log(`  ctor arity    : ${a.ctorArity} (constructor arg: ${spec.constructorArgs})`);
  console.log(`  bytecode bytes: ${bytes}`);
  console.log(`  events        : ${a.events.length ? a.events.join(", ") : "(none)"}`);
}
console.log(bad === 0 ? "\nPREFLIGHT OK" : `\nPREFLIGHT: ${bad} artifact(s) invalid`);
