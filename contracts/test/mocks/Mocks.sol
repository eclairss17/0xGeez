// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IWotsVerifier} from "../../src/IWotsVerifier.sol";
import {IAggregationPool} from "../../src/IAggregationPool.sol";

/// @dev Always-accept verifier for escrow state-machine/invariant tests. Real cross-language WOTS
///      verification is covered separately in Escrow.t.sol and CrossLang.t.sol against WotsVerifier.
contract MockVerifier is IWotsVerifier {
    mapping(uint256 => bool) public burned;
    bool public verifyResult = true;

    function setVerify(bool v) external {
        verifyResult = v;
    }

    function verifyAndConsume(uint256 leaf, bytes32, bytes32[67] calldata, bytes32[] calldata) external {
        require(!burned[leaf], "leaf reused");
        burned[leaf] = true;
    }

    function verify(uint256, bytes32, bytes32[67] calldata, bytes32[] calldata) external view returns (bool) {
        return verifyResult;
    }
}

/// @dev Pool stub whose finality verdict is set per claim by the test.
contract MockPool is IAggregationPool {
    mapping(bytes32 => bool) public final_;

    function setFinal(uint256 batchId, bytes32 claimHash, bool v) external {
        final_[keccak256(abi.encode(batchId, claimHash))] = v;
    }

    function bond() external payable {}
    function postBatch(bytes32, uint32, bytes32) external pure returns (uint256) {
        return 0;
    }
    function challenge(uint256, uint256, bytes calldata, bytes32[] calldata, bytes calldata) external {}
    function finalize(uint256) external {}

    function isClaimFinal(uint256 batchId, bytes32 claimHash, bytes32[] calldata, uint256)
        external
        view
        returns (bool)
    {
        return final_[keccak256(abi.encode(batchId, claimHash))];
    }
}
