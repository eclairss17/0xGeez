// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {AggregationPool} from "../src/AggregationPool.sol";
import {IWotsVerifier} from "../src/IWotsVerifier.sol";
import {WotsVerifier} from "../src/WotsVerifier.sol";
import {MockVerifier} from "./mocks/Mocks.sol";

contract AggregationPoolTest is Test {
    AggregationPool pool;
    WotsVerifier verifier;
    address aggregator = address(0xA66);
    address challenger = address(0xC44);
    uint64 constant WINDOW = 1 hours;

    string j;
    bytes32 claimsRoot;
    uint32 count;

    function setUp() public {
        j = vm.readFile("./test/fixtures/pool-vectors.json");
        verifier = new WotsVerifier(
            vm.parseJsonBytes32(j, ".seed"), vm.parseJsonBytes32(j, ".root"), vm.parseJsonUint(j, ".height")
        );
        pool = new AggregationPool(verifier, 1 ether, WINDOW);
        claimsRoot = vm.parseJsonBytes32(j, ".claimsRoot");
        count = uint32(vm.parseJsonUint(j, ".count"));
        vm.deal(aggregator, 10 ether);
        vm.prank(aggregator);
        pool.bond{value: 2 ether}();
    }

    function _post() internal returns (uint256 id) {
        vm.prank(aggregator);
        id = pool.postBatch(claimsRoot, count, keccak256("proof"));
    }

    function test_postBatch_requiresBond() public {
        vm.prank(challenger);
        vm.expectRevert(AggregationPool.InsufficientBond.selector);
        pool.postBatch(claimsRoot, count, keccak256("proof"));
    }

    function test_finalize_then_claimFinal() public {
        uint256 id = _post();
        vm.warp(block.timestamp + WINDOW + 1);
        pool.finalize(id);
        bytes32 leafHash = vm.parseJsonBytes32(j, ".honest.leafHash");
        bytes32[] memory inclusion = vm.parseJsonBytes32Array(j, ".honest.inclusion");
        uint256 index = vm.parseJsonUint(j, ".honest.index");
        assertTrue(pool.isClaimFinal(id, leafHash, inclusion, index));
        assertFalse(pool.isClaimFinal(id, leafHash, inclusion, index + 1)); // wrong index
        assertFalse(pool.isClaimFinal(id, keccak256("nope"), inclusion, index)); // wrong leaf
    }

    function test_finalize_beforeWindowReverts() public {
        uint256 id = _post();
        vm.expectRevert(AggregationPool.WindowOpen.selector);
        pool.finalize(id);
    }

    function test_challenge_slashesInvalidClaim() public {
        uint256 id = _post();
        bytes memory claim = vm.parseJsonBytes(j, ".invalid.claimBytes");
        bytes memory sig = vm.parseJsonBytes(j, ".invalid.signatureBytes");
        bytes32[] memory inclusion = vm.parseJsonBytes32Array(j, ".invalid.inclusion");
        uint256 index = vm.parseJsonUint(j, ".invalid.index");

        vm.prank(challenger);
        pool.challenge(id, index, claim, inclusion, sig);

        assertEq(pool.bondOf(aggregator), 0);
        assertEq(challenger.balance, 2 ether); // slashed bond paid to challenger
        assertTrue(pool.batches(id).slashed);
    }

    function test_challenge_validClaimReverts() public {
        uint256 id = _post();
        bytes memory claim = vm.parseJsonBytes(j, ".honest.claimBytes");
        bytes memory sig = vm.parseJsonBytes(j, ".honest.signatureBytes");
        bytes32[] memory inclusion = vm.parseJsonBytes32Array(j, ".honest.inclusion");
        uint256 index = vm.parseJsonUint(j, ".honest.index");
        vm.prank(challenger);
        vm.expectRevert(AggregationPool.NoFraud.selector);
        pool.challenge(id, index, claim, inclusion, sig);
    }

    function test_challenge_sigMismatchReverts() public {
        uint256 id = _post();
        // invalid claim (commits a tampered sigHash) challenged with the honest claim's signature bytes
        bytes memory claim = vm.parseJsonBytes(j, ".invalid.claimBytes");
        bytes memory wrongSig = vm.parseJsonBytes(j, ".honest.signatureBytes");
        bytes32[] memory inclusion = vm.parseJsonBytes32Array(j, ".invalid.inclusion");
        uint256 index = vm.parseJsonUint(j, ".invalid.index");
        vm.prank(challenger);
        vm.expectRevert(AggregationPool.SigMismatch.selector);
        pool.challenge(id, index, claim, inclusion, wrongSig);
    }

    function test_challenge_badInclusionReverts() public {
        uint256 id = _post();
        bytes memory claim = vm.parseJsonBytes(j, ".invalid.claimBytes");
        bytes memory sig = vm.parseJsonBytes(j, ".invalid.signatureBytes");
        bytes32[] memory inclusion = vm.parseJsonBytes32Array(j, ".invalid.inclusion");
        uint256 wrongIndex = vm.parseJsonUint(j, ".honest.index"); // mismatched index -> wrong root
        vm.prank(challenger);
        vm.expectRevert(AggregationPool.BadInclusion.selector);
        pool.challenge(id, wrongIndex, claim, inclusion, sig);
    }

    function test_challenge_afterFinalizeReverts() public {
        uint256 id = _post();
        vm.warp(block.timestamp + WINDOW + 1);
        pool.finalize(id);
        bytes memory claim = vm.parseJsonBytes(j, ".invalid.claimBytes");
        bytes memory sig = vm.parseJsonBytes(j, ".invalid.signatureBytes");
        bytes32[] memory inclusion = vm.parseJsonBytes32Array(j, ".invalid.inclusion");
        uint256 index = vm.parseJsonUint(j, ".invalid.index");
        vm.prank(challenger);
        vm.expectRevert(AggregationPool.BatchClosed.selector);
        pool.challenge(id, index, claim, inclusion, sig);
    }

    function test_cannotFinalizeSlashedBatch() public {
        uint256 id = _post();
        bytes memory claim = vm.parseJsonBytes(j, ".invalid.claimBytes");
        bytes memory sig = vm.parseJsonBytes(j, ".invalid.signatureBytes");
        bytes32[] memory inclusion = vm.parseJsonBytes32Array(j, ".invalid.inclusion");
        uint256 index = vm.parseJsonUint(j, ".invalid.index");
        vm.prank(challenger);
        pool.challenge(id, index, claim, inclusion, sig);
        vm.warp(block.timestamp + WINDOW + 1);
        vm.expectRevert(AggregationPool.BatchClosed.selector);
        pool.finalize(id);
    }
}
