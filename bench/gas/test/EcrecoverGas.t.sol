// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";

/// Measure 8 (MEASURED row): ECDSA secp256k1 verification via the ecrecover precompile, the baseline
/// a classical EVM signature verification costs. Measured as a calling contract sees it.
contract EcrecoverGasTest is Test {
    function recoverSample(bytes32 digest, uint8 v, bytes32 r, bytes32 s) external view returns (uint256 gas, address who) {
        uint256 g0 = gasleft();
        who = ecrecover(digest, v, r, s);
        gas = g0 - gasleft();
    }

    function test_ecrecover_gas() public {
        string memory out = "../results/raw/gas-ecrecover.csv";
        vm.writeFile(out, "i,gas\n");
        uint256 pk = 0xA11CE;
        for (uint256 i = 0; i < 200; i++) {
            bytes32 digest = keccak256(abi.encodePacked("ecr", i));
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
            (uint256 g, address who) = this.recoverSample(digest, v, r, s);
            require(who == vm.addr(pk), "recover mismatch");
            vm.writeLine(out, string.concat(vm.toString(i), ",", vm.toString(g)));
        }
    }
}
