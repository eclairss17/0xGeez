// Writes cross-language fixtures for the endorsement digest, consumed by contracts/test/EndorseLib.t.sol.
import { keccak256, toUtf8Bytes, getAddress } from "ethers";
import { writeFileSync } from "node:fs";
import { endorseDigest } from "../src/crypto/endorse.js";

const inputs = [
  { chainId: 296, escrow: getAddress("0x000000000000000000000000000000000000a6e5"), paymentId: keccak256(toUtf8Bytes("pay/1")), requestDigest: keccak256(toUtf8Bytes("req/1")), amount: 1000, nonce: 0 },
  { chainId: 296, escrow: getAddress("0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf"), paymentId: keccak256(toUtf8Bytes("pay/2")), requestDigest: keccak256(toUtf8Bytes("req/2")), amount: 250000, nonce: 7 },
  { chainId: 1, escrow: getAddress("0x0000000000000000000000000000000000000001"), paymentId: keccak256(toUtf8Bytes("pay/3")), requestDigest: keccak256(toUtf8Bytes("req/3")), amount: 1, nonce: 4294967295 },
];

const vectors = inputs.map((i) => ({ ...i, e: endorseDigest(i.chainId, i.escrow, i.paymentId, i.requestDigest, i.amount, i.nonce) }));
writeFileSync(new URL("../../contracts/test/fixtures/endorse-vectors.json", import.meta.url), JSON.stringify({ count: vectors.length, vectors }));
console.log(`wrote ${vectors.length} endorse vectors, first e ${vectors[0].e}`);
