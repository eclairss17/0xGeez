// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {EndorseLib} from "../src/EndorseLib.sol";

/// The endorsement digest computed in TypeScript (agent/src/crypto/endorse.ts) must match EndorseLib.
contract EndorseLibTest is Test {
    function test_matchesTypeScript() public view {
        string memory j = vm.readFile("./test/fixtures/endorse-vectors.json");
        uint256 n = vm.parseJsonUint(j, ".count");
        assertGt(n, 0);
        for (uint256 i = 0; i < n; i++) {
            string memory p = string.concat(".vectors[", vm.toString(i), "]");
            bytes32 e = EndorseLib.digest(
                vm.parseJsonUint(j, string.concat(p, ".chainId")),
                vm.parseJsonAddress(j, string.concat(p, ".escrow")),
                vm.parseJsonBytes32(j, string.concat(p, ".paymentId")),
                vm.parseJsonBytes32(j, string.concat(p, ".requestDigest")),
                vm.parseJsonUint(j, string.concat(p, ".amount")),
                vm.parseJsonUint(j, string.concat(p, ".nonce"))
            );
            assertEq(e, vm.parseJsonBytes32(j, string.concat(p, ".e")), "endorsement digest mismatch");
        }
    }
}
