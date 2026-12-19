import fs from "node:fs";
import path from "node:path";

// the artifact roots are configurable so the toolchain also runs from a readable
// location (the CI job runs as a non-root user and cannot read /root)
const CANON = process.env.SCP_CANON_DIR || "/root/finish/canon-build";
const NFT = process.env.SCP_NFT_DIR || "/root/finish/nft-build";

export const CANONICAL_ARTIFACTS = [
  {
    key: "JustitiaRight",
    name: "JustitiaRight",
    description: "Justitia Reputation ERC20 token (JRBase + JustitiaRight)",
    abiPath: path.join(CANON, "JustitiaRight.abi"),
    binPath: path.join(CANON, "JustitiaRight.bin"),
    constructorArgs: "none",
  },
  {
    key: "CrossFundsPool",
    name: "CrossFundsPool",
    description: "Cross-chain funds router pool",
    abiPath: path.join(CANON, "CrossFundsPool.abi"),
    binPath: path.join(CANON, "CrossFundsPool.bin"),
    constructorArgs: "none",
  },
  {
    key: "NftNest",
    name: "NftNest",
    description: "ERC721 collection with nested child NFTs",
    abiPath: path.join(NFT, "NftNest.abi"),
    binPath: path.join(NFT, "NftNest.bin"),
    // constructor(address initialOwner)
    constructorArgs: "walletAddress",
  },
];


// the app itself: tronik_PrivNFT (hardhat artifacts)
const PRIVNFT = process.env.SCP_PRIVNFT_DIR || "/root/web3/tronik_PrivNFT/artifacts/contracts";

export const APP_ARTIFACTS = [
  {
    key: "PrivateNFT",
    name: "TronikPrivateNFT",
    description: "tronik_PrivNFT ERC721 collection (owner-signature mint via the TVM precompiles)",
    hardhatArtifact: path.join(PRIVNFT, "PrivateNFT.sol/PrivateNFT.json"),
    constructorArgs: "walletAddress",
  },
  {
    key: "NftNest",
    name: "TronikNftNest",
    description: "tronik_PrivNFT nested NFT contract (parent/child nest)",
    hardhatArtifact: path.join(PRIVNFT, "NftNest.sol/NftNest.json"),
    constructorArgs: "walletAddress",
  },
];

export function readAbi(file) {
  const raw = fs.readFileSync(file, "utf8").trim();
  const abi = JSON.parse(raw);
  if (!Array.isArray(abi)) throw new Error(`ABI at ${file} is not a JSON array`);
  return abi;
}

export function readBytecode(file) {
  const hex = fs.readFileSync(file, "utf8").trim();
  if (!/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error(`Bytecode at ${file} is not plain hex`);
  }
  if (hex.length % 2 !== 0) {
    throw new Error(`Bytecode at ${file} has an odd number of hex chars`);
  }
  return `0x${hex}`;
}

export function ctorArity(abi) {
  const ctor = abi.find((e) => e.type === "constructor");
  return ctor ? (ctor.inputs ?? []).length : 0;
}

export function eventSignatures(abi) {
  return abi
    .filter((e) => e.type === "event")
    .map((e) => `${e.name}(${(e.inputs ?? []).map((i) => i.type).join(",")})`);
}

export function loadArtifact(spec) {
  const abi = readAbi(spec.abiPath);
  const bytecode = readBytecode(spec.binPath);
  const arity = ctorArity(abi);
  const declared = spec.constructorArgs === "none" ? 0 : 1;
  if (arity !== declared) {
    throw new Error(
      `${spec.key}: constructor arity mismatch (ABI=${arity}, manifest=${declared})`,
    );
  }
  return { ...spec, abi, bytecode, ctorArity: arity, events: eventSignatures(abi) };
}

/** Reads a hardhat artifact JSON (abi + bytecode) into the same shape as the flat files. */
export function loadHardhatArtifact(spec) {
  const raw = JSON.parse(fs.readFileSync(spec.hardhatArtifact, "utf8"));
  const abi = raw.abi;
  if (!Array.isArray(abi)) throw new Error(`ABI in ${spec.hardhatArtifact} is not a JSON array`);
  const bytecode = raw.bytecode;
  if (typeof bytecode !== "string" || !/^0x[0-9a-fA-F]+$/.test(bytecode)) {
    throw new Error(`Bytecode in ${spec.hardhatArtifact} is not 0x-prefixed hex`);
  }
  const ctor = abi.find((e) => e.type === "constructor");
  return {
    key: spec.key,
    name: spec.name,
    description: spec.description,
    abi,
    bytecode,
    ctorArity: ctor ? (ctor.inputs ?? []).length : 0,
    events: eventSignatures(abi),
  };
}
