// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {WotsVerifier} from "contracts/WotsVerifier.sol";

/// Periodic cross-language check at scale: every TypeScript-signed vector (default 2000, in chunk
/// files bench/results/raw/xlang-*.json) verifies on-chain (non-consuming verify; height-6 leaf reuse
/// across messages is fine for a validity check). Proves TS and Solidity agree on 2000 random sigs.
contract CrossLang2000Test is Test {
    function test_xlang_2000() public {
        string memory meta = vm.readFile("../results/raw/xlang-meta.json");
        uint256 chunks = vm.parseJsonUint(meta, ".chunks");
        uint256 total = vm.parseJsonUint(meta, ".total");
        WotsVerifier v = new WotsVerifier(vm.parseJsonBytes32(meta, ".seed"), vm.parseJsonBytes32(meta, ".root"), vm.parseJsonUint(meta, ".height"));
        uint256 ok;
        for (uint256 c = 0; c < chunks; c++) {
            string memory j = vm.readFile(string.concat("../results/raw/xlang-", vm.toString(c), ".json"));
            uint256 n = vm.parseJsonUint(j, ".count");
            uint256 fp;
            assembly { fp := mload(0x40) }
            for (uint256 i = 0; i < n; i++) {
                string memory p = string.concat(".vectors[", vm.toString(i), "]");
                bytes32[] memory s = vm.parseJsonBytes32Array(j, string.concat(p, ".sig"));
                bytes32[67] memory sig;
                for (uint256 k = 0; k < 67; k++) sig[k] = s[k];
                if (v.verify(vm.parseJsonUint(j, string.concat(p, ".leaf")), vm.parseJsonBytes32(j, string.concat(p, ".m")), sig, vm.parseJsonBytes32Array(j, string.concat(p, ".path")))) ok++;
                assembly { mstore(0x40, fp) } // reclaim this iteration's memory
            }
        }
        assertEq(ok, total, "all TS vectors must verify on-chain");
        vm.writeFile("../results/xlang-2000.json", string.concat("{\"measure\":\"cross-language vectors (on-chain)\",\"count\":", vm.toString(total), ",\"verified_on_chain\":", vm.toString(ok), ",\"chunks\":", vm.toString(chunks), ",\"height\":6}\n"));
    }
}
