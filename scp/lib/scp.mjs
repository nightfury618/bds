import crypto from "node:crypto";

export const TERMINAL_TX_STATES = new Set([
  "COMPLETE",
  "FAILED",
  "DENIED",
  "CANCELLED",
]);

export const FEE_MEDIUM = { type: "level", config: { feeLevel: "MEDIUM" } };

export function uuid() {
  return crypto.randomUUID();
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Prints only the non-secret part of an API key (the PREFIX before the first colon). */
export function redactKey(apiKey) {
  const idx = apiKey.indexOf(":");
  return idx > 0 ? `${apiKey.slice(0, idx)}:***` : "[non-standard key format]";
}

export function errText(e) {
  const status = e?.response?.status;
  const body = e?.response?.data;
  return [
    e?.message ?? "unknown error",
    status !== undefined ? `HTTP ${status}` : null,
    body ? JSON.stringify(body) : null,
  ]
    .filter(Boolean)
    .join(" | ");
}

/** Polls a Developer-Controlled Wallets transaction until it reaches a terminal state. */
export async function pollTransaction(walletsClient, txId, { intervalMs = 3000, timeoutMs = 15 * 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    const res = await walletsClient.getTransaction({ id: txId });
    const tx = res.data?.transaction;
    last = tx;
    const state = tx?.state;
    if (TERMINAL_TX_STATES.has(state)) return tx;
    if (Date.now() > deadline) {
      throw new Error(`Transaction ${txId} did not reach a terminal state in ${timeoutMs}ms (last state: ${state})`);
    }
    await sleep(intervalMs);
  }
}

/** Polls an SCP contract until deployment status is COMPLETE or FAILED. */
export async function pollContract(scpClient, contractId, { intervalMs = 3000, timeoutMs = 15 * 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    const res = await scpClient.getContract({ id: contractId });
    const contract = res.data?.contract;
    last = contract;
    if (contract?.status === "COMPLETE" || contract?.status === "FAILED") return contract;
    if (Date.now() > deadline) {
      throw new Error(`Contract ${contractId} did not reach COMPLETE/FAILED in ${timeoutMs}ms (last status: ${contract?.status})`);
    }
    await sleep(intervalMs);
  }
}

/** Polls the native balance of a wallet until it is above zero (or the deadline passes). */
export async function waitForNativeBalance(walletsClient, walletId, { intervalMs = 5000, timeoutMs = 5 * 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let balances = [];
  for (;;) {
    const res = await walletsClient.getWalletTokenBalance({ id: walletId });
    balances = res.data?.tokenBalances ?? [];
    const native = balances.find((b) => b.token?.isNative);
    if (native && BigInt(native.amount ?? "0") > 0n) return balances;
    if (Date.now() > deadline) return balances;
    await sleep(intervalMs);
  }
}
