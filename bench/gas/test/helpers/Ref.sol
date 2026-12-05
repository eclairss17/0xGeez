// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// Reference WOTS+/XMSS signer in plain Solidity (same construction as contracts/test/WotsVerifier.t.sol),
/// used only to produce valid signatures/trees for bench measurements. The contracts under test are the
/// real contracts/src/*.sol, unmodified.
library Ref {
    function step(bytes32 seed, uint256 leaf, uint256 i, uint256 j, bytes32 x) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(seed, uint32(leaf), uint16(i), uint8(j), x));
    }
    function digits(bytes32 m) internal pure returns (uint8[67] memory d) {
        uint256 c;
        for (uint256 i = 0; i < 32; i++) { uint8 b = uint8(m[i]); d[2*i] = b >> 4; d[2*i+1] = b & 15; c += 30 - (b >> 4) - (b & 15); }
        d[64] = uint8((c >> 8) & 15); d[65] = uint8((c >> 4) & 15); d[66] = uint8(c & 15);
    }
    function sk(bytes32 master, uint256 leaf, uint256 i) internal pure returns (bytes32) { return keccak256(abi.encode(master, leaf, i)); }
    function leafHash(bytes32 seed, bytes32 master, uint256 leaf) internal pure returns (bytes32) {
        bytes32[67] memory pk;
        for (uint256 i = 0; i < 67; i++) { bytes32 x = sk(master, leaf, i); for (uint256 j = 0; j < 15; j++) x = step(seed, leaf, i, j, x); pk[i] = x; }
        return keccak256(abi.encodePacked(bytes1(0x00), seed, uint32(leaf), pk));
    }
    function sign(bytes32 seed, bytes32 master, uint256 leaf, bytes32 m) internal pure returns (bytes32[67] memory s) {
        uint8[67] memory d = digits(m);
        for (uint256 i = 0; i < 67; i++) { bytes32 x = sk(master, leaf, i); for (uint256 j = 0; j < d[i]; j++) x = step(seed, leaf, i, j, x); s[i] = x; }
    }
    function node(bytes32 l, bytes32 r) internal pure returns (bytes32) { return keccak256(abi.encodePacked(bytes1(0x01), l, r)); }
}
