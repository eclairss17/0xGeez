// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IAggregationPool} from "./IAggregationPool.sol";
import {IWotsVerifier} from "./IWotsVerifier.sol";

/// @title AggregationPool
/// @notice Optimistic aggregation of many agents' one-time WOTS+ endorsements into one posted claims root.
///         An aggregator bonds, posts a root over claim leaves and an off-chain leanVM aggregate-proof
///         digest, and is slashed during the challenge window if any single claim is shown invalid.
/// @dev    Canonical claim leaf (shared with Escrow and the TS aggregator), RFC 6962 prefixed:
///           leafHash = keccak256(0x00 || leaf(32) || message(32) || sigHash(32))
///           sigHash  = keccak256(sig[0..67] || path[0..h])
///         Binding sigHash into the leaf makes a challenge sound: the challenger must reveal the exact
///         committed signature, so an honest aggregator cannot be framed with a bogus signature.
contract AggregationPool is IAggregationPool {
    IWotsVerifier public immutable verifier;
    uint256 public immutable minBond;
    uint64 public immutable challengeWindow;

    Batch[] private _batches;
    mapping(address => uint256) public bondOf;
    uint256 public totalBonded;

    error InsufficientBond();
    error BatchClosed();
    error WindowOpen();
    error WindowClosed();
    error BadInclusion();
    error SigMismatch();
    error NoFraud();

    modifier validBatch(uint256 batchId) {
        if (batchId >= _batches.length) revert BatchClosed();
        _;
    }

    constructor(IWotsVerifier verifier_, uint256 minBond_, uint64 challengeWindow_) {
        verifier = verifier_;
        minBond = minBond_;
        challengeWindow = challengeWindow_;
    }

    function batchCount() external view returns (uint256) {
        return _batches.length;
    }

    function batches(uint256 batchId) external view validBatch(batchId) returns (Batch memory) {
        return _batches[batchId];
    }

    function bond() external payable {
        bondOf[msg.sender] += msg.value;
        totalBonded += msg.value;
    }

    function postBatch(bytes32 claimsRoot, uint32 count, bytes32 proofDigest) external returns (uint256 batchId) {
        if (bondOf[msg.sender] < minBond) revert InsufficientBond();
        batchId = _batches.length;
        _batches.push(Batch(msg.sender, claimsRoot, uint64(block.timestamp), count, false, false));
        emit BatchPosted(batchId, msg.sender, claimsRoot, count, proofDigest);
    }

    /// @notice Slash the aggregator if claim #claimIndex is in the batch but its committed signature is invalid.
    function challenge(
        uint256 batchId,
        uint256 claimIndex,
        bytes calldata claim,
        bytes32[] calldata inclusion,
        bytes calldata signature
    ) external validBatch(batchId) {
        Batch storage b = _batches[batchId];
        if (b.finalized || b.slashed) revert BatchClosed();
        if (block.timestamp > b.postedAt + challengeWindow) revert WindowClosed();

        (uint256 leaf, bytes32 message, bytes32 sigHash) = abi.decode(claim, (uint256, bytes32, bytes32));
        bytes32 leafHash = keccak256(abi.encodePacked(hex"00", leaf, message, sigHash));
        if (!_verifyInclusion(b.claimsRoot, leafHash, claimIndex, inclusion)) revert BadInclusion();

        (bytes32[67] memory sig, bytes32[] memory path) = abi.decode(signature, (bytes32[67], bytes32[]));
        if (keccak256(abi.encodePacked(sig, path)) != sigHash) revert SigMismatch();
        if (verifier.verify(leaf, message, sig, path)) revert NoFraud(); // committed signature is valid: no fraud

        b.slashed = true;
        uint256 reward = bondOf[b.aggregator];
        bondOf[b.aggregator] = 0;
        totalBonded -= reward;
        emit BatchChallenged(batchId, msg.sender, claimIndex);
        if (reward != 0) {
            (bool ok,) = payable(msg.sender).call{value: reward}("");
            require(ok, "reward failed");
        }
    }

    function finalize(uint256 batchId) external validBatch(batchId) {
        Batch storage b = _batches[batchId];
        if (b.finalized || b.slashed) revert BatchClosed();
        if (block.timestamp <= b.postedAt + challengeWindow) revert WindowOpen();
        b.finalized = true;
        emit BatchFinalized(batchId);
    }

    function isClaimFinal(uint256 batchId, bytes32 claimHash, bytes32[] calldata inclusion, uint256 index)
        external
        view
        returns (bool)
    {
        if (batchId >= _batches.length) return false;
        Batch storage b = _batches[batchId];
        return b.finalized && _verifyInclusion(b.claimsRoot, claimHash, index, inclusion);
    }

    /// @dev RFC 6962 inclusion over a power-of-two padded tree: inner node = keccak256(0x01 || left || right),
    ///      sibling side chosen by the index bit at each height (matches agent/src/crypto).
    function _verifyInclusion(bytes32 root_, bytes32 leafHash, uint256 index, bytes32[] calldata proof)
        private
        pure
        returns (bool)
    {
        bytes32 node = leafHash;
        uint256 idx = index;
        for (uint256 h = 0; h < proof.length; h++) {
            bytes32 sib = proof[h];
            if (idx & 1 == 0) {
                node = keccak256(abi.encodePacked(hex"01", node, sib));
            } else {
                node = keccak256(abi.encodePacked(hex"01", sib, node));
            }
            idx >>= 1;
        }
        return node == root_;
    }
}
