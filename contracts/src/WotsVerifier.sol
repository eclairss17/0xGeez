// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title WotsVerifier
/// @notice WOTS+ (n=32, w=16, len=67) one-time signatures under an XMSS Merkle root,
///         with an on-chain bitmap that makes leaf reuse impossible.
/// @dev Chain step:  H(seed || leaf u32 || chain u16 || step u8 || x)          (71 bytes)
///      Leaf:        H(0x00 || seed || leaf u32 || pk[0..67])                  (RFC 6962 leaf prefix)
///      Inner node:  H(0x01 || left || right)                                  (RFC 6962 node prefix)
library Wots {
    uint256 internal constant LEN = 67;

    /// @dev Reconstructs the XMSS root implied by (leaf, message, signature, auth path).
    function computeRoot(bytes32 seed, uint256 leaf, bytes32 m, bytes32[67] calldata sig, bytes32[] calldata path)
        internal
        pure
        returns (bytes32 node)
    {
        assembly {
            let buf := mload(0x40) // scratch only; free-memory pointer is never advanced or overwritten
            let pkb := add(buf, 0x60)
            // pk buffer: 0x00 | seed | leaf | pk[67]
            mstore8(pkb, 0x00)
            mstore(add(pkb, 1), seed)
            mstore(add(pkb, 0x21), shl(224, leaf))
            mstore(buf, seed)
            let csum := 0
            for { let i := 0 } lt(i, 67) { i := add(i, 1) } {
                let d
                switch lt(i, 64)
                case 1 {
                    d := and(shr(sub(252, mul(i, 4)), m), 15)
                    csum := add(csum, sub(15, d))
                }
                default {
                    if eq(i, 64) { d := and(shr(8, csum), 15) }
                    if eq(i, 65) { d := and(shr(4, csum), 15) }
                    if eq(i, 66) { d := and(csum, 15) }
                }
                let x := calldataload(add(sig, mul(i, 32)))
                mstore(add(buf, 0x20), or(shl(224, leaf), shl(208, i)))
                for { let j := d } lt(j, 15) { j := add(j, 1) } {
                    mstore8(add(buf, 0x26), j)
                    mstore(add(buf, 0x27), x)
                    x := keccak256(buf, 71)
                }
                mstore(add(pkb, add(0x25, mul(i, 32))), x)
            }
            node := keccak256(pkb, add(0x25, mul(67, 32)))
            let idx := leaf
            for { let h := 0 } lt(h, path.length) { h := add(h, 1) } {
                let sib := calldataload(add(path.offset, mul(h, 32)))
                mstore8(buf, 0x01)
                switch and(idx, 1)
                case 0 { mstore(add(buf, 1), node) mstore(add(buf, 0x21), sib) }
                default { mstore(add(buf, 1), sib) mstore(add(buf, 0x21), node) }
                node := keccak256(buf, 0x41)
                idx := shr(1, idx)
            }
        }
    }
}

import {IWotsVerifier} from "./IWotsVerifier.sol";

contract WotsVerifier is IWotsVerifier {
    error LeafReused(uint256 leaf);
    error BadSignature();

    bytes32 public immutable seed;
    bytes32 public immutable root;
    uint256 public immutable height;
    mapping(uint256 => uint256) private _used;

    event Consumed(uint256 indexed leaf, bytes32 indexed message);

    constructor(bytes32 seed_, bytes32 root_, uint256 height_) {
        seed = seed_;
        root = root_;
        height = height_;
    }

    function isUsed(uint256 leaf) public view returns (bool) {
        return _used[leaf >> 8] & (1 << (leaf & 255)) != 0;
    }

    /// @notice Non-consuming validity check used by the aggregation pool's fraud challenge.
    function verify(uint256 leaf, bytes32 m, bytes32[67] calldata sig, bytes32[] calldata path)
        external
        view
        returns (bool)
    {
        if (path.length != height || leaf >> height != 0) return false;
        return Wots.computeRoot(seed, leaf, m, sig, path) == root;
    }

    /// @notice Verifies a one-time signature and burns its leaf. Reverts on reuse or forgery.
    function verifyAndConsume(uint256 leaf, bytes32 m, bytes32[67] calldata sig, bytes32[] calldata path) external {
        if (isUsed(leaf)) revert LeafReused(leaf);
        if (path.length != height || leaf >> height != 0) revert BadSignature();
        if (Wots.computeRoot(seed, leaf, m, sig, path) != root) revert BadSignature();
        _used[leaf >> 8] |= 1 << (leaf & 255);
        emit Consumed(leaf, m);
    }
}
