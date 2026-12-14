#!/usr/bin/env node
/** craftSend.js — sign a craft tx locally (homestead for chainId 0) and send raw to justitia.
 *  usage: node craftSend.js <gatewayPort> <chainId> <fromKeyHex> <toHex|nil> <amount> <payloadHex|nil>
 */
const { ethers } = require("/root/NFT-Toolbox/node_modules/ethers");
const { RLP } = ethers.utils;

const [port, chainIdStr, keyHex, to, amountStr, payloadHex] = process.argv.slice(2);
const chainId = BigInt(chainIdStr);
const KEY = "0x" + keyHex.replace(/^0x/, "");

async function j(method, params) {
  const r = await fetch(`http://127.0.0.1:${port}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return r.json();
}

(async () => {
  const sk = new ethers.utils.SigningKey(KEY);
  const pub64 = ethers.utils.computePublicKey(sk.publicKey).slice(4);
  const from = "41" + ethers.utils.keccak256("0x" + pub64).slice(-40);
  console.log("from:", from);

  const fromHex20 = "0x" + from.slice(4);
  const nonceRes = await j("eth_getTransactionCount", [fromHex20, "latest"]);
  const nonce = nonceRes.result || "0x";
  const price = "0x01", gas = "0x600000";
  const amount = "0x";
  const payload = payloadHex && payloadHex !== "nil" ? "0x" + payloadHex.replace(/^0x/, "") : "0x";

  // craft.TxData field order: [nonce, price, gasLimit, Recipient, Amount, Payload] (+ V,R,S)
  // Recipient rlp:"nil": empty for contract creation
  const toEnc = to === "nil" ? "0x" : "0x" + to.replace(/^0x/, "");
  const unsigned = [nonce, price, gas, toEnc, amount, payload];

  // hash pre-image: chainId != 0 -> append [chainId, 0, 0]; chainId 0 -> plain 6 fields (homestead)
  const hashContent = chainId !== BigInt(0) ? unsigned.concat(["0x" + chainId.toString(16), "0x", "0x"]) : unsigned;
  const digest = ethers.utils.keccak256(RLP.encode(hashContent));
  const sig = sk.signDigest(digest);
  const v = chainId !== BigInt(0)
    ? "0x" + (Number(sig.recoveryParam) + 35 + BigInt(chainId) * 2n).toString(16)
    : "0x" + (Number(sig.recoveryParam) + 27).toString(16);
  const r = "0x" + sig.r.slice(2), s = "0x" + sig.s.slice(2);

  const txRlp = RLP.encode(unsigned.concat([v, r, s]));
  const resp = await j("eth_sendRawTransaction", [txRlp]);
  console.log("sendRaw ->", JSON.stringify(resp));
})();
