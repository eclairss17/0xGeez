// Writes escrow integration fixtures consumed by contracts/test/Escrow.t.sol.
// The payment id depends only on (agent, merchant, requestDigest, maxPrice, deadline, nonce) — not on
// chainid or contract address — so it is precomputable here and the on-chain id matches byte for byte.
import { keygen, signLeaf, verify } from "../src/crypto/xmss.js";
import { keccak256, toUtf8Bytes, AbiCoder, Wallet, getAddress } from "ethers";
import { writeFileSync } from "node:fs";

const H = 6;
const k = keygen(keccak256(toUtf8Bytes("esc/seed")), keccak256(toUtf8Bytes("esc/master")), H);

// Merchant signs ECDSA, so its address must derive from a private key the Solidity test also holds (pk = 1).
const merchant = getAddress(new Wallet("0x0000000000000000000000000000000000000000000000000000000000000001").address);
const agent = getAddress("0x000000000000000000000000000000000000a6e5"); // fixed; test pranks this as msg.sender
const requestDigest = keccak256(toUtf8Bytes("req/weather-forecast"));
const maxPrice = 1000n;
const deadline = 9223372036854775807n; // 2^63-1
const nonce = 0n;

const id = keccak256(
  AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "bytes32", "uint256", "uint64", "uint256"],
    [agent, merchant, requestDigest, maxPrice, deadline, nonce],
  ),
);

const leaf = 5;
const s = signLeaf(k, leaf, id);
if (!verify(k.seed, k.root, id, s)) throw new Error("ts self-verify failed");

writeFileSync(new URL("../../contracts/test/fixtures/escrow-vectors.json", import.meta.url), JSON.stringify({
  seed: k.seed, root: k.root, height: H,
  agent, merchant, requestDigest, maxPrice: maxPrice.toString(), deadline: deadline.toString(),
  id, leaf, sig: s.sig, path: s.path,
}));
console.log(`wrote escrow fixtures, id ${id}, root ${k.root}`);
