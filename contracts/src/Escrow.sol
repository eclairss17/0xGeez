// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IEscrow} from "./IEscrow.sol";
import {IAggregationPool} from "./IAggregationPool.sol";
import {IWotsVerifier} from "./IWotsVerifier.sol";

/// @title Escrow
/// @notice Request-bound escrow for agent payments. An agent locks funds against a merchant's signed
///         price commitment. Release needs the agent's one-time WOTS+ endorsement of the payment id,
///         either directly or carried in a finalized aggregation batch. A merchant that served the wrong
///         resource (I3) or charged above its commitment (I2) is refuted on-chain: the agent is refunded
///         and the merchant's bond is slashed to the agent.
/// @dev    Canonical batch claim leaf (shared with AggregationPool + the TS aggregator):
///         keccak256(0x00 || leaf(32) || id(32) || sigHash(32)) (RFC 6962 leaf prefix).
contract Escrow is IEscrow {
    bytes32 private constant PRICE_TAG = keccak256("0xgeez/price/v1");
    bytes32 private constant SERVED_TAG = keccak256("0xgeez/served/v1");
    bytes32 private constant CHARGE_TAG = keccak256("0xgeez/charge/v1");

    IWotsVerifier public immutable verifier;
    IAggregationPool public immutable pool;
    uint256 public immutable minBond;

    mapping(bytes32 => Payment) private _payments;
    mapping(address => uint256) public bondOf;
    uint256 public totalLocked; // sum of amounts in Locked state
    uint256 public totalBonded; // sum of live merchant bonds
    uint256 private _nonce;
    uint256 private _lock = 1;

    error BadState();
    error NotMerchantSig();
    error NoFraud();
    error InsufficientBond();
    error NotExpired();
    error ClaimNotFinal();
    error Reentrancy();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(IWotsVerifier verifier_, IAggregationPool pool_, uint256 minBond_) {
        verifier = verifier_;
        pool = pool_;
        minBond = minBond_;
    }

    function payments(bytes32 id) external view returns (Payment memory) {
        return _payments[id];
    }

    function bondMerchant() external payable {
        bondOf[msg.sender] += msg.value;
        totalBonded += msg.value;
        emit MerchantBonded(msg.sender, msg.value);
    }

    function lock(address merchant, bytes32 requestDigest, uint256 maxPrice, uint64 deadline, bytes calldata priceCommitmentSig)
        external
        payable
        returns (bytes32 id)
    {
        if (msg.value == 0) revert BadState();
        if (bondOf[merchant] < minBond) revert InsufficientBond();
        bytes32 digest = keccak256(abi.encode(PRICE_TAG, block.chainid, address(this), merchant, requestDigest, maxPrice));
        if (_recover(digest, priceCommitmentSig) != merchant) revert NotMerchantSig();

        id = keccak256(abi.encode(msg.sender, merchant, requestDigest, maxPrice, deadline, _nonce++));
        if (_payments[id].state != State.None) revert BadState();
        _payments[id] =
            Payment(msg.sender, merchant, msg.value, requestDigest, maxPrice, deadline, State.Locked);
        totalLocked += msg.value;
        emit Locked(id, msg.sender, merchant, msg.value, requestDigest);
    }

    function releaseDirect(bytes32 id, uint256 leaf, bytes32[67] calldata sig, bytes32[] calldata path)
        external
        nonReentrant
    {
        Payment storage p = _payments[id];
        if (p.state != State.Locked) revert BadState();
        verifier.verifyAndConsume(leaf, id, sig, path); // reverts on forgery or leaf reuse
        _release(id, p);
    }

    function releaseViaBatch(bytes32 id, uint256 batchId, uint256 leaf, bytes32 sigHash, bytes32[] calldata inclusion, uint256 index)
        external
        nonReentrant
    {
        Payment storage p = _payments[id];
        if (p.state != State.Locked) revert BadState();
        // Canonical claim leaf shared with AggregationPool and the TS aggregator: the endorsement binds
        // the signature (sigHash) so a fraud challenge cannot frame an honest aggregator.
        bytes32 claimHash = keccak256(abi.encodePacked(hex"00", leaf, id, sigHash));
        if (!pool.isClaimFinal(batchId, claimHash, inclusion, index)) revert ClaimNotFinal();
        _release(id, p);
    }

    function proveSubstitution(bytes32 id, bytes32 servedDigest, bytes calldata merchantResponseSig)
        external
        nonReentrant
    {
        Payment storage p = _payments[id];
        if (p.state != State.Locked) revert BadState();
        bytes32 digest = keccak256(abi.encode(SERVED_TAG, block.chainid, address(this), id, servedDigest));
        if (_recover(digest, merchantResponseSig) != p.merchant) revert NotMerchantSig();
        if (servedDigest == p.requestDigest) revert NoFraud();
        _refundAndSlash(id, p, 3);
    }

    function proveOvercharge(bytes32 id, uint256 charged, bytes calldata merchantChargeSig) external nonReentrant {
        Payment storage p = _payments[id];
        if (p.state != State.Locked) revert BadState();
        bytes32 digest = keccak256(abi.encode(CHARGE_TAG, block.chainid, address(this), id, charged));
        if (_recover(digest, merchantChargeSig) != p.merchant) revert NotMerchantSig();
        if (charged <= p.maxPrice) revert NoFraud();
        _refundAndSlash(id, p, 2);
    }

    function refundExpired(bytes32 id) external nonReentrant {
        Payment storage p = _payments[id];
        if (p.state != State.Locked) revert BadState();
        if (block.timestamp <= p.deadline) revert NotExpired();
        p.state = State.Refunded;
        totalLocked -= p.amount;
        emit Refunded(id, 0);
        _pay(p.agent, p.amount);
    }

    function _release(bytes32 id, Payment storage p) private {
        p.state = State.Released;
        uint256 amount = p.amount;
        totalLocked -= amount;
        emit Released(id, amount);
        _pay(p.merchant, amount);
    }

    function _refundAndSlash(bytes32 id, Payment storage p, uint8 code) private {
        p.state = State.Refunded;
        uint256 amount = p.amount;
        totalLocked -= amount;
        uint256 slash = bondOf[p.merchant];
        if (slash != 0) {
            bondOf[p.merchant] = 0;
            totalBonded -= slash;
            emit MerchantSlashed(p.merchant, id, slash);
        }
        emit Refunded(id, code);
        _pay(p.agent, amount + slash);
    }

    function _pay(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        require(ok, "pay failed");
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return address(0);
        // reject the upper range of s to prevent signature malleability (EIP-2)
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            return address(0);
        }
        return ecrecover(digest, v, r, s);
    }
}
