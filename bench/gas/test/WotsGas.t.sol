// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {WotsVerifier, Wots} from "contracts/WotsVerifier.sol";

/// Reference signer in plain Solidity (same construction as contracts/test/WotsVerifier.t.sol),
/// used only to produce valid signatures for the gas benchmark. The verifier contract under test
/// is the real contracts/src/WotsVerifier.sol, unmodified.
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

/// Measure 1: on-chain WOTS+ verification gas over 1,000 random messages per XMSS height.
/// The auth-path siblings are arbitrary (the verifier only re-hashes them up to the root), so any
/// height is measurable without materializing 2^h leaves. leafHash is message-independent, so one
/// fixed leaf verifies every random message against the same deployed root.
/// Per-sample work is done in an external call (`this.sampleGas`) so EVM memory is reclaimed each
/// iteration; heights are separate txs so memory never accumulates across the whole sweep.
contract WotsGasTest is Test {
    bytes32 constant SEED = keccak256("0xgeez/bench/seed");
    bytes32 constant MASTER = keccak256("0xgeez/bench/master");
    uint256 constant LEAF = 0;
    uint256 constant N = 1000;

    function _siblings(uint256 h) internal pure returns (bytes32[] memory p) {
        p = new bytes32[](h);
        for (uint256 i = 0; i < h; i++) p[i] = keccak256(abi.encodePacked("0xgeez/bench/sib", h, i));
    }

    function _root(uint256 h, bytes32[] memory sibs) internal pure returns (bytes32 node) {
        node = Ref.leafHash(SEED, MASTER, LEAF);
        uint256 idx = LEAF;
        for (uint256 i = 0; i < h; i++) {
            node = (idx & 1) == 0 ? Ref.node(node, sibs[i]) : Ref.node(sibs[i], node);
            idx >>= 1;
        }
    }

    /// One sample in its own call frame: sign, measure verify (view) and verifyAndConsume (state
    /// reset so each sample burns a fresh leaf word). Returns the two gas figures.
    function sampleGas(WotsVerifier v, bytes32 m, bytes32[] calldata sibs)
        external
        returns (uint256 verifyGas, uint256 consumeGas)
    {
        bytes32[67] memory sig = Ref.sign(SEED, MASTER, LEAF, m);
        uint256 g0 = gasleft();
        v.verify(LEAF, m, sig, sibs);
        verifyGas = g0 - gasleft();

        uint256 snap = vm.snapshotState();
        g0 = gasleft();
        v.verifyAndConsume(LEAF, m, sig, sibs);
        consumeGas = g0 - gasleft();
        vm.revertToState(snap);
    }

    /// Exact calldata byte counts for one real verifyAndConsume call at this height (selector + args).
    function _emitCalldata(uint256 h, bytes32 m, bytes32[67] memory sig, bytes32[] memory sibs) internal {
        bytes memory cd = abi.encodeCall(WotsVerifier.verifyAndConsume, (LEAF, m, sig, sibs));
        uint256 zero;
        for (uint256 i = 0; i < cd.length; i++) if (cd[i] == 0) zero++;
        string memory f = string.concat("../results/raw/gas-wots-cd-h", vm.toString(h), ".csv");
        vm.writeFile(f, "height,calldata_bytes,zero_bytes,nonzero_bytes\n");
        vm.writeLine(f, string.concat(vm.toString(h), ",", vm.toString(cd.length), ",", vm.toString(zero), ",", vm.toString(cd.length - zero)));
    }

    function _sweep(uint256 h) internal {
        string memory out = string.concat("../results/raw/gas-wots-h", vm.toString(h), ".csv");
        vm.writeFile(out, "height,i,verify_gas,consume_gas\n");
        bytes32[] memory sibs = _siblings(h);
        WotsVerifier v = new WotsVerifier(SEED, _root(h, sibs), h);
        for (uint256 i = 0; i < N; i++) {
            bytes32 m = keccak256(abi.encodePacked("0xgeez/bench/gasmsg", h, i));
            (uint256 vg, uint256 cg) = this.sampleGas(v, m, sibs);
            vm.writeLine(out, string.concat(vm.toString(h), ",", vm.toString(i), ",", vm.toString(vg), ",", vm.toString(cg)));
            if (i == 0) _emitCalldata(h, keccak256(abi.encodePacked("0xgeez/bench/gasmsg", h, i)), Ref.sign(SEED, MASTER, LEAF, m), sibs);
        }
    }

    function test_gas_h4() public { _sweep(4); }
    function test_gas_h10() public { _sweep(10); }
    function test_gas_h16() public { _sweep(16); }
    function test_gas_h20() public { _sweep(20); }
}
