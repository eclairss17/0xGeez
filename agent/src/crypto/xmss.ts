import { leafHash, node, sign, leafFromSig } from "./wots.js";

export interface XmssKey { seed: string; master: string; height: number; levels: string[][]; root: string; }

export function keygen(seed: string, master: string, height: number): XmssKey {
  let lvl = Array.from({ length: 1 << height }, (_, i) => leafHash(seed, master, i));
  const levels = [lvl];
  while (lvl.length > 1) { const nx: string[] = []; for (let i = 0; i < lvl.length; i += 2) nx.push(node(lvl[i], lvl[i + 1])); levels.push(nx); lvl = nx; }
  return { seed, master, height, levels, root: lvl[0] };
}
export function authPath(k: XmssKey, leaf: number): string[] {
  return Array.from({ length: k.height }, (_, h) => k.levels[h][(leaf >> h) ^ 1]);
}
export function signLeaf(k: XmssKey, leaf: number, m: string) { return { leaf, sig: sign(k.seed, k.master, leaf, m), path: authPath(k, leaf) }; }
export function verify(seed: string, root: string, m: string, s: { leaf: number; sig: string[]; path: string[] }): boolean {
  let n = leafFromSig(seed, s.leaf, m, s.sig);
  s.path.forEach((sib, h) => { n = ((s.leaf >> h) & 1) === 0 ? node(n, sib) : node(sib, n); });
  return n === root;
}
