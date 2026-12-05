// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {AgentRegistry} from "../src/AgentRegistry.sol";

contract AgentRegistryTest is Test {
    AgentRegistry reg;
    address agent = address(0xA6E5);
    bytes32 wotsRoot = keccak256("wots-root");
    bytes32 leanPk = keccak256("lean-pk");

    function setUp() public {
        reg = new AgentRegistry();
    }

    function test_registerAndRead() public {
        vm.prank(agent);
        reg.register(wotsRoot, leanPk);
        (bytes32 w, bytes32 l, bool r) = reg.keysOf(agent);
        assertEq(w, wotsRoot);
        assertEq(l, leanPk);
        assertTrue(r);
        assertTrue(reg.isRegistered(agent));
    }

    function test_reRegisterUpdates() public {
        vm.startPrank(agent);
        reg.register(wotsRoot, leanPk);
        bytes32 newLean = keccak256("lean-pk-2");
        reg.register(wotsRoot, newLean);
        vm.stopPrank();
        (, bytes32 l,) = reg.keysOf(agent);
        assertEq(l, newLean);
    }

    function test_rejectsZeroKey() public {
        vm.prank(agent);
        vm.expectRevert(AgentRegistry.ZeroKey.selector);
        reg.register(bytes32(0), leanPk);
    }

    function test_unregisteredReadsFalse() public view {
        assertFalse(reg.isRegistered(address(0xBEEF)));
    }
}
