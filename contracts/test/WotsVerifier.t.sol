// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import "../src/WotsVerifier.sol";

/// Reference signer written in plain Solidity (independent of the assembly verifier).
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

contract WotsVerifierTest {
    uint256 constant H = 4; // 16 leaves: small enough to build a full real tree in-test
    bytes32 constant SEED = keccak256("0xgeez/seed");
    bytes32 constant MASTER = keccak256("0xgeez/master");
    bytes32[16] leaves;
    WotsVerifier v;

    function setUp() public {
        bytes32[] memory lvl = new bytes32[](16);
        for (uint256 i = 0; i < 16; i++) { leaves[i] = Ref.leafHash(SEED, MASTER, i); lvl[i] = leaves[i]; }
        for (uint256 n = 16; n > 1; n /= 2) for (uint256 i = 0; i < n / 2; i++) lvl[i] = Ref.node(lvl[2*i], lvl[2*i+1]);
        v = new WotsVerifier(SEED, lvl[0], H);
    }

    function path(uint256 leaf) internal view returns (bytes32[] memory p) {
        p = new bytes32[](H);
        bytes32[] memory lvl = new bytes32[](16);
        for (uint256 i = 0; i < 16; i++) lvl[i] = leaves[i];
        uint256 idx = leaf;
        for (uint256 h = 0; h < H; h++) {
            p[h] = lvl[idx ^ 1];
            uint256 n = 16 >> h;
            for (uint256 i = 0; i < n / 2; i++) lvl[i] = Ref.node(lvl[2*i], lvl[2*i+1]);
            idx >>= 1;
        }
    }

    function testFuzz_validSignatureVerifies(uint8 leafSeed, bytes32 m) public {
        uint256 leaf = leafSeed % 16;
        v.verifyAndConsume(leaf, m, Ref.sign(SEED, MASTER, leaf, m), path(leaf));
        require(v.isUsed(leaf), "leaf not burned");
    }

    function testFuzz_wrongMessageRejected(uint8 leafSeed, bytes32 m, bytes32 other) public {
        if (m == other) return;
        uint256 leaf = leafSeed % 16;
        bytes32[67] memory s = Ref.sign(SEED, MASTER, leaf, m);
        try v.verifyAndConsume(leaf, other, s, path(leaf)) { revert("forgery accepted"); } catch {}
    }

    function testFuzz_bitFlipRejected(bytes32 m, uint8 chainIdx, uint8 bitIdx) public {
        bytes32[67] memory s = Ref.sign(SEED, MASTER, 3, m);
        s[chainIdx % 67] ^= bytes32(uint256(1) << bitIdx);
        try v.verifyAndConsume(3, m, s, path(3)) { revert("tampered sig accepted"); } catch {}
    }

    function testFuzz_wrongLeafRejected(bytes32 m) public {
        bytes32[67] memory s = Ref.sign(SEED, MASTER, 5, m);
        try v.verifyAndConsume(6, m, s, path(6)) { revert("cross-leaf accepted"); } catch {}
    }

    function test_reuseRejected() public {
        bytes32 m = keccak256("pay");
        v.verifyAndConsume(7, m, Ref.sign(SEED, MASTER, 7, m), path(7));
        try v.verifyAndConsume(7, m, Ref.sign(SEED, MASTER, 7, m), path(7)) { revert("reuse accepted"); } catch {}
    }

    function test_wrongPathLengthRejected() public {
        bytes32 m = keccak256("pay");
        bytes32[] memory p = new bytes32[](H - 1);
        try v.verifyAndConsume(1, m, Ref.sign(SEED, MASTER, 1, m), p) { revert("short path accepted"); } catch {}
    }

    function test_outOfRangeLeafRejected() public {
        bytes32 m = keccak256("pay");
        try v.verifyAndConsume(16, m, Ref.sign(SEED, MASTER, 16, m), path(0)) { revert("oob leaf accepted"); } catch {}
    }
}
