// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {WotsVerifier, Wots} from "contracts/WotsVerifier.sol";
import {Ref} from "./helpers/Ref.sol";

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
