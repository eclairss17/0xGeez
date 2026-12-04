// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice One-time WOTS+ signature verification under an XMSS Merkle root.
interface IWotsVerifier {
    /// @notice Verifies a one-time signature and burns its leaf. Reverts on reuse or forgery.
    function verifyAndConsume(uint256 leaf, bytes32 m, bytes32[67] calldata sig, bytes32[] calldata path) external;

    /// @notice Non-consuming validity check.
    function verify(uint256 leaf, bytes32 m, bytes32[67] calldata sig, bytes32[] calldata path)
        external
        view
        returns (bool);
}
