// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Request-bound escrow. Funds lock to (requestDigest, committedPrice, merchant).
///         Release requires the agent's PQ endorsement (direct or via a finalized aggregation batch).
///         Refund + merchant slash on fraud proof: merchant-signed response digest != bound request digest (I3),
///         or charged amount outside the merchant-signed price commitment (I2).
interface IEscrow {
    enum State { None, Locked, Released, Refunded }
    struct Payment {
        address agent;
        address merchant;
        uint256 amount;
        bytes32 requestDigest;
        uint256 maxPrice;
        uint64 deadline;
        State state;
    }

    event Locked(bytes32 indexed id, address indexed agent, address indexed merchant, uint256 amount, bytes32 requestDigest);
    event Released(bytes32 indexed id, uint256 amount);
    event Refunded(bytes32 indexed id, uint8 reasonCode); // 0=expiry, 2=overcharge (I2), 3=substitution (I3)
    event MerchantBonded(address indexed merchant, uint256 amount);
    event MerchantSlashed(address indexed merchant, bytes32 indexed id, uint256 amount);

    function lock(address merchant, bytes32 requestDigest, uint256 maxPrice, uint64 deadline, bytes calldata priceCommitmentSig)
        external
        payable
        returns (bytes32 id);
    function releaseDirect(bytes32 id, uint256 leaf, bytes32[67] calldata sig, bytes32[] calldata path) external;
    function releaseViaBatch(bytes32 id, uint256 batchId, uint256 leaf, bytes32 sigHash, bytes32[] calldata inclusion, uint256 index) external;
    function proveSubstitution(bytes32 id, bytes32 servedDigest, bytes calldata merchantResponseSig) external;
    function proveOvercharge(bytes32 id, uint256 charged, bytes calldata merchantChargeSig) external;
    function refundExpired(bytes32 id) external;
    function bondMerchant() external payable;
}
