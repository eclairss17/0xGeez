// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import "forge-std/Test.sol";
import "../src/WotsVerifier.sol";

/// Signatures produced by the TypeScript agent (agent/src/crypto) must verify on-chain, byte for byte.
contract CrossLangTest is Test {
    function test_tsSignaturesVerifyOnChain() public {
        string memory j = vm.readFile("./test/fixtures/vectors.json");
        WotsVerifier v = new WotsVerifier(vm.parseJsonBytes32(j, ".seed"), vm.parseJsonBytes32(j, ".root"), vm.parseJsonUint(j, ".height"));
        uint256 n = vm.parseJsonUint(j, ".count");
        for (uint256 i = 0; i < n; i++) {
            string memory p = string.concat(".vectors[", vm.toString(i), "]");
            bytes32[] memory s = vm.parseJsonBytes32Array(j, string.concat(p, ".sig"));
            bytes32[67] memory sig; for (uint256 c = 0; c < 67; c++) sig[c] = s[c];
            v.verifyAndConsume(vm.parseJsonUint(j, string.concat(p, ".leaf")), vm.parseJsonBytes32(j, string.concat(p, ".m")), sig, vm.parseJsonBytes32Array(j, string.concat(p, ".path")));
        }
        assertGt(n, 0);
    }
}
