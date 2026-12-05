// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";

/// Measure 6: Winternitz parameter sweep. A bench-only generalized WOTS+ (keccak, n=32) verifier for
/// w in {4,16,256}. The chain-step preimage matches the shipped verifier: H(seed||leaf u32||chain u16||
/// step u8||x). Larger w => fewer, longer chains => smaller signature but more on-chain hashes. We
/// measure the w-dependent cost (leaf reconstruction from the signature); the Merkle path + leaf
/// bitmap are w-independent (see Measure 1). w=16 reproduces the shipped len=67 exactly.
contract WotsWSweepTest is Test {
    bytes32 constant SEED = keccak256("0xgeez/wsweep/seed");
    bytes32 constant MASTER = keccak256("0xgeez/wsweep/master");
    uint256 constant LEAF = 7;
    string constant OUT = "../results/raw/gas-wsweep.csv";

    function params(uint256 w) public pure returns (uint256 lw, uint256 md, uint256 cd, uint256 len) {
        if (w == 4) { lw = 2; md = 128; cd = 5; }
        else if (w == 16) { lw = 4; md = 64; cd = 3; }
        else if (w == 256) { lw = 8; md = 32; cd = 2; }
        else revert("unsupported w");
        len = md + cd;
    }

    function digits(uint256 w, bytes32 m) public pure returns (uint256[] memory d) {
        (uint256 lw, uint256 md, uint256 cd, uint256 len) = params(w);
        d = new uint256[](len);
        uint256 mm = uint256(m);
        uint256 mask = w - 1;
        uint256 csum;
        for (uint256 i = 0; i < md; i++) { uint256 di = (mm >> (256 - (i + 1) * lw)) & mask; d[i] = di; csum += mask - di; }
        for (uint256 j = 0; j < cd; j++) d[md + j] = (csum >> ((cd - 1 - j) * lw)) & mask;
    }

    function stepH(uint256 leaf, uint256 i, uint256 j, bytes32 x) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(SEED, uint32(leaf), uint16(i), uint8(j), x));
    }

    function signRef(uint256 w, uint256 leaf, bytes32 m) public pure returns (bytes32[] memory s) {
        (, , , uint256 len) = params(w);
        uint256[] memory d = digits(w, m);
        s = new bytes32[](len);
        for (uint256 i = 0; i < len; i++) {
            bytes32 x = keccak256(abi.encode(MASTER, leaf, i));
            for (uint256 j = 0; j < d[i]; j++) x = stepH(leaf, i, j, x);
            s[i] = x;
        }
    }

    /// Reconstruct the XMSS leaf hash from (w, message, signature) — the w-dependent verification work.
    /// pk is built in a single array and packed once (O(len)) so the measured gas reflects the keccak
    /// chain walks, matching the shipped assembly verifier's cost structure rather than a naive concat.
    function leafFromSig(uint256 w, uint256 leaf, bytes32 m, bytes32[] memory sig) public pure returns (bytes32) {
        (, , , uint256 len) = params(w);
        uint256[] memory d = digits(w, m);
        bytes32[] memory pk = new bytes32[](len);
        for (uint256 i = 0; i < len; i++) {
            bytes32 x = sig[i];
            for (uint256 j = d[i]; j < w - 1; j++) x = stepH(leaf, i, j, x);
            pk[i] = x;
        }
        return keccak256(abi.encodePacked(bytes1(0x00), SEED, uint32(leaf), pk));
    }

    /// Measure leaf reconstruction gas in a fresh call frame (bounds memory across samples).
    function sampleW(uint256 w, uint256 leaf, bytes32 m) external view returns (uint256 gas) {
        bytes32[] memory sig = signRef(w, leaf, m);
        uint256 g0 = gasleft();
        leafFromSig(w, leaf, m, sig);
        gas = g0 - gasleft();
    }

    function _sweep(uint256 w, uint256 n) internal {
        string memory out = string.concat("../results/raw/gas-wsweep-w", vm.toString(w), ".csv");
        vm.writeFile(out, "w,i,leaf_gas\n");
        for (uint256 i = 0; i < n; i++) {
            bytes32 m = keccak256(abi.encodePacked("0xgeez/wsweep", w, i));
            uint256 g = this.sampleW(w, LEAF, m);
            vm.writeLine(out, string.concat(vm.toString(w), ",", vm.toString(i), ",", vm.toString(g)));
        }
    }

    function test_w4() public { _sweep(4, 200); }
    function test_w16() public { _sweep(16, 200); }
    function test_w256() public { _sweep(256, 60); }
}
