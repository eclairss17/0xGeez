// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice The single 32-byte digest an agent endorses, over both schemes (keccak WOTS+ and leanXMSS).
///         Binding the payment id, the request, the amount and a nonce means the endorsement — and the
///         leanVM aggregate proof built from it — covers the actual payment, not just an opaque id.
/// @dev    Byte-identical to agent/src/crypto/endorse.ts; covered by the cross-language fixture.
library EndorseLib {
    bytes32 internal constant ENDORSE_TAG = keccak256("0xgeez/endorse/v1");

    function digest(
        uint256 chainId,
        address escrow,
        bytes32 paymentId,
        bytes32 requestDigest,
        uint256 amount,
        uint256 nonce
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(ENDORSE_TAG, chainId, escrow, paymentId, requestDigest, amount, nonce));
    }
}
