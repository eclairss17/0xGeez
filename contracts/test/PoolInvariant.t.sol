// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {AggregationPool} from "../src/AggregationPool.sol";
import {IWotsVerifier} from "../src/IWotsVerifier.sol";
import {MockVerifier} from "./mocks/Mocks.sol";

/// Drives the pool through random bond / post / finalize / slash sequences on single-leaf batches.
/// The mock verifier reports every committed signature invalid, so every challenge is a valid slash.
contract PoolHandler is Test {
    AggregationPool public pool;
    uint64 public window;
    bytes[] public claims;
    bytes[] public sigs;
    bool[] public open;

    constructor(AggregationPool p, uint64 w) {
        pool = p;
        window = w;
        vm.deal(address(this), 1_000 ether);
        pool.bond{value: 100 ether}();
    }

    receive() external payable {}

    function _build(uint256 n) internal pure returns (bytes memory claim, bytes memory sig, bytes32 root) {
        bytes32[67] memory s;
        bytes32[] memory path = new bytes32[](0);
        bytes32 message = keccak256(abi.encodePacked("m", n));
        bytes32 sigHash = keccak256(abi.encodePacked(s, path));
        claim = abi.encode(n, message, sigHash);
        sig = abi.encode(s, path);
        root = keccak256(abi.encodePacked(hex"00", n, message, sigHash));
    }

    function bondMore(uint96 amt) external {
        amt = uint96(bound(amt, 0.01 ether, 50 ether));
        if (address(this).balance < amt) return;
        pool.bond{value: amt}();
    }

    function post(uint96 n) external {
        if (pool.bondOf(address(this)) < pool.minBond()) return;
        (bytes memory claim, bytes memory sig, bytes32 root) = _build(n);
        try pool.postBatch(root, 1, keccak256("p")) returns (uint256 id) {
            require(id == claims.length, "id drift");
            claims.push(claim);
            sigs.push(sig);
            open.push(true);
        } catch {}
    }

    function finalizeOne(uint256 i) external {
        if (claims.length == 0) return;
        i %= claims.length;
        if (!open[i]) return;
        vm.warp(block.timestamp + window + 1);
        try pool.finalize(i) {
            open[i] = false;
        } catch {}
    }

    function slashOne(uint256 i) external {
        if (claims.length == 0) return;
        i %= claims.length;
        if (!open[i]) return;
        bytes32[] memory inc = new bytes32[](0);
        try pool.challenge(i, 0, claims[i], inc, sigs[i]) {
            open[i] = false;
        } catch {}
    }
}

contract PoolInvariantTest is Test {
    AggregationPool pool;
    MockVerifier verifier;
    PoolHandler handler;
    uint64 constant WINDOW = 1 hours;

    function setUp() public {
        verifier = new MockVerifier();
        verifier.setVerify(false); // every committed signature is invalid -> challenges slash
        pool = new AggregationPool(IWotsVerifier(address(verifier)), 1 ether, WINDOW);
        handler = new PoolHandler(pool, WINDOW);
        targetContract(address(handler));
    }

    /// Every wei the pool holds is a live bond; slashing moves the bond out and decrements the total together.
    function invariant_poolSolvent() public view {
        assertEq(address(pool).balance, pool.totalBonded());
    }
}
