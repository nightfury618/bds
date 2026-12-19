#!/usr/bin/env node
/**
 * Generates a 32-byte Entity Secret, registers it with Circle (which returns the
 * one-time recovery file), and stores the secret locally with 0600 permissions.
 *
 * Requires a Circle Developer API key in PREFIX:ID:SECRET form:
 *   export CIRCLE_API_KEY='TEST_API_KEY:<id>:<secret>'
 *
 * The secret is never printed to stdout and never written to the repository.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { registerEntitySecretCiphertext } from "@circle-fin/developer-controlled-wallets";
import { redactKey } from "./lib/scp.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const SECRET_DIR = path.join(ROOT, ".secrets");
const RECOVERY_DIR = path.join(SECRET_DIR, "recovery");
const SECRET_FILE = path.join(SECRET_DIR, "entity-secret");

async function main() {
  const apiKey = process.env.CIRCLE_API_KEY;
  if (!apiKey) {
    console.error("CIRCLE_API_KEY is not set.");
    console.error("Export a Circle Developer API key first, e.g.");
    console.error("  export CIRCLE_API_KEY='TEST_API_KEY:<id>:<secret>'");
    process.exit(2);
  }
  if (!/^[A-Z_]+_API_KEY:[^:]+:.+$/.test(apiKey)) {
    console.error("CIRCLE_API_KEY does not look like PREFIX:ID:SECRET (expected e.g. TEST_API_KEY:...)");
    process.exit(2);
  }

  fs.mkdirSync(RECOVERY_DIR, { recursive: true, mode: 0o700 });

  const entitySecret = crypto.randomBytes(32).toString("hex");
  console.log(`Registering a freshly generated entity secret with ${redactKey(apiKey)}...`);

  const res = await registerEntitySecretCiphertext({
    apiKey,
    entitySecret,
    recoveryFileDownloadPath: RECOVERY_DIR,
  });

  fs.writeFileSync(SECRET_FILE, entitySecret, { mode: 0o600 });
  fs.writeFileSync(
    path.join(SECRET_DIR, "entity-secret.meta.json"),
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        apiKeyPrefix: apiKey.includes(":") ? apiKey.split(":")[0] : "non-standard",
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );

  console.log(`Entity secret registered.`);
  console.log(`  entity secret : ${SECRET_FILE} (mode 0600)`);
  console.log(`  recovery file : ${RECOVERY_DIR}/recovery_file_*.dat`);
  console.log(`  exported      : export ENTITY_SECRET="$(cat ${SECRET_FILE})"`);
}

main().catch((e) => {
  console.error(`Entity secret registration failed: ${e?.message ?? e}`);
  if (e?.response?.status) console.error(`  HTTP ${e.response.status}`);
  if (e?.response?.data) console.error(`  ${JSON.stringify(e.response.data)}`);
  process.exit(1);
});
