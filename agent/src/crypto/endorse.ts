// The single 32-byte digest an agent endorses over both schemes. Byte-identical to
// contracts/src/EndorseLib.sol; covered by the cross-language fixture.
import { keccak256, toUtf8Bytes, AbiCoder } from "ethers";

export const ENDORSE_TAG = keccak256(toUtf8Bytes("0xgeez/endorse/v1"));

export function endorseDigest(
  chainId: bigint | number,
  escrow: string,
  paymentId: string,
  requestDigest: string,
  amount: bigint | number,
  nonce: bigint | number,
): string {
  return keccak256(
    AbiCoder.defaultAbiCoder().encode(
      ["bytes32", "uint256", "address", "bytes32", "bytes32", "uint256", "uint256"],
      [ENDORSE_TAG, chainId, escrow, paymentId, requestDigest, amount, nonce],
    ),
  );
}
