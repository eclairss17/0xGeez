// RFC 6962 Merkle tree over aggregation-pool claims, byte-identical to contracts/src/AggregationPool.sol.
//   claim leaf: H(0x00 || leaf u256 || message || sigHash)
//   sigHash:    H(sig[0..67] || path[0..h])
//   inner node: H(0x01 || left || right)
// Leaves are padded up to a power of two with a fixed sentinel so index-bit inclusion proofs match the EVM.
import { keccak256, concat, zeroPadValue, toBeHex, toUtf8Bytes, AbiCoder } from "ethers";
import { node } from "./wots.js";

// Padding sentinel for odd trees. Purely a TS-side build convention: the EVM only ever re-hashes the
// sibling nodes carried in an inclusion proof, so this value never needs a Solidity counterpart.
export const PAD = keccak256(toUtf8Bytes("0xgeez/pad/v1"));
const u256 = (n: number | bigint) => zeroPadValue(toBeHex(n), 32);

export function sigHashOf(sig: string[], path: string[]): string {
  return keccak256(concat([...sig, ...path]));
}
export function claimLeaf(leaf: number | bigint, message: string, sigHash: string): string {
  return keccak256(concat(["0x00", u256(leaf), message, sigHash]));
}
export function claimBytes(leaf: number | bigint, message: string, sigHash: string): string {
  return AbiCoder.defaultAbiCoder().encode(["uint256", "bytes32", "bytes32"], [leaf, message, sigHash]);
}
export function signatureBytes(sig: string[], path: string[]): string {
  return AbiCoder.defaultAbiCoder().encode(["bytes32[67]", "bytes32[]"], [sig, path]);
}

export interface Tree { levels: string[][]; root: string; size: number; count: number; }

export function buildTree(leaves: string[]): Tree {
  const count = leaves.length;
  let size = 1;
  while (size < count) size <<= 1;
  const lvl = leaves.slice();
  while (lvl.length < size) lvl.push(PAD);
  const levels = [lvl.slice()];
  let cur = lvl;
  while (cur.length > 1) {
    const nx: string[] = [];
    for (let i = 0; i < cur.length; i += 2) nx.push(node(cur[i], cur[i + 1]));
    levels.push(nx);
    cur = nx;
  }
  return { levels, root: cur[0], size, count };
}

export function inclusionProof(t: Tree, index: number): string[] {
  const depth = t.levels.length - 1;
  return Array.from({ length: depth }, (_, h) => t.levels[h][(index >> h) ^ 1]);
}
