// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Optimistic aggregation of many agents' PQ endorsements into one posted claim root.
///         An aggregator bonds HBAR, posts a root of (agentKeyRoot, leaf, message) claims backed by an
///         off-chain leanVM aggregate proof, and is slashed if any single claim is shown invalid
///         by submitting that one signature to the on-chain WotsVerifier during the challenge window.
interface IAggregationPool {
    struct Batch { address aggregator; bytes32 claimsRoot; uint64 postedAt; uint32 count; bool finalized; bool slashed; }

    event BatchPosted(uint256 indexed batchId, address indexed aggregator, bytes32 claimsRoot, uint32 count, bytes32 proofDigest);
    event BatchChallenged(uint256 indexed batchId, address indexed challenger, uint256 claimIndex);
    event BatchFinalized(uint256 indexed batchId);

    function bond() external payable;
    function postBatch(bytes32 claimsRoot, uint32 count, bytes32 proofDigest) external returns (uint256 batchId);
    function challenge(uint256 batchId, uint256 claimIndex, bytes calldata claim, bytes32[] calldata inclusion, bytes calldata signature) external;
    function finalize(uint256 batchId) external;
    function isClaimFinal(uint256 batchId, bytes32 claimHash, bytes32[] calldata inclusion, uint256 index) external view returns (bool);
}
