// WOTS+ (n=32, w=16, len=67) over keccak256, byte-identical to contracts/src/WotsVerifier.sol.
// Chain step: H(seed || leaf u32 || chain u16 || step u8 || x)   Leaf: H(0x00 || seed || leaf u32 || pk[67])
import { keccak256, getBytes, concat, hexlify, toBeHex, zeroPadValue } from "ethers";

export const LEN = 67, W = 16;
const u32 = (n: number) => zeroPadValue(toBeHex(n), 4);
const u16 = (n: number) => zeroPadValue(toBeHex(n), 2);
const u8 = (n: number) => zeroPadValue(toBeHex(n), 1);

export function digits(m: string): number[] {
  const b = getBytes(m); const d: number[] = []; let c = 0;
  for (const x of b) { d.push(x >> 4, x & 15); c += 30 - (x >> 4) - (x & 15); }
  d.push((c >> 8) & 15, (c >> 4) & 15, c & 15);
  return d;
}
export function chain(seed: string, leaf: number, i: number, start: number, steps: number, x: string): string {
  for (let j = start; j < start + steps; j++) x = keccak256(concat([seed, u32(leaf), u16(i), u8(j), x]));
  return x;
}
/** Secret chain start derived from a 32-byte master (key compaction: no per-leaf secrets stored). */
export function skChain(master: string, leaf: number, i: number): string {
  return keccak256(concat(["0x30786765657a2f736b", master, u32(leaf), u16(i)])); // "0xgeez/sk"
}
export function leafHash(seed: string, master: string, leaf: number): string {
  const pk: string[] = [];
  for (let i = 0; i < LEN; i++) pk.push(chain(seed, leaf, i, 0, W - 1, skChain(master, leaf, i)));
  return keccak256(concat(["0x00", seed, u32(leaf), ...pk]));
}
export function sign(seed: string, master: string, leaf: number, m: string): string[] {
  const d = digits(m);
  return d.map((di, i) => chain(seed, leaf, i, 0, di, skChain(master, leaf, i)));
}
/** Off-chain verify: returns the leaf hash implied by the signature. */
export function leafFromSig(seed: string, leaf: number, m: string, sig: string[]): string {
  const d = digits(m);
  const pk = sig.map((s, i) => chain(seed, leaf, i, d[i], W - 1 - d[i], s));
  return keccak256(concat(["0x00", seed, u32(leaf), ...pk]));
}
export const node = (l: string, r: string) => keccak256(concat(["0x01", l, r]));
export { hexlify };
