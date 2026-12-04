// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {Escrow} from "../src/Escrow.sol";
import {IEscrow} from "../src/IEscrow.sol";
import {IWotsVerifier} from "../src/IWotsVerifier.sol";
import {IAggregationPool} from "../src/IAggregationPool.sol";
import {MockVerifier, MockPool} from "./mocks/Mocks.sol";

/// Drives the escrow through random lock / bond / release / refund sequences. The handler is the agent;
/// the merchant is a known key so price and fraud signatures are valid.
contract EscrowHandler is Test {
    bytes32 constant PRICE_TAG = keccak256("0xgeez/price/v1");
    bytes32 constant CHARGE_TAG = keccak256("0xgeez/charge/v1");
    uint256 constant MERCHANT_PK = 1;

    Escrow public escrow;
    MockPool public pool;
    address public merchant;
    bytes32[] public ids;
    mapping(bytes32 => bool) public active;
    uint256 public leafCtr;

    constructor(Escrow e, MockPool p) {
        escrow = e;
        pool = p;
        merchant = vm.addr(MERCHANT_PK);
        vm.deal(address(this), 1_000 ether);
        vm.deal(merchant, 1_000 ether);
        vm.prank(merchant);
        escrow.bondMerchant{value: 50 ether}();
    }

    receive() external payable {}

    function _priceSig(bytes32 rd, uint256 mp) internal view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encode(PRICE_TAG, block.chainid, address(escrow), merchant, rd, mp));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(MERCHANT_PK, digest);
        return abi.encodePacked(r, s, v);
    }

    function bondMore(uint96 amt) external {
        amt = uint96(bound(amt, 0.01 ether, 20 ether));
        if (merchant.balance < amt) return;
        vm.prank(merchant);
        escrow.bondMerchant{value: amt}();
    }

    function lock(uint96 amt, bytes32 rd, uint32 mp) external {
        amt = uint96(bound(amt, 0.01 ether, 5 ether));
        if (address(this).balance < amt || escrow.bondOf(merchant) < escrow.minBond()) return;
        try escrow.lock{value: amt}(merchant, rd, mp, uint64(block.timestamp + 1 days), _priceSig(rd, mp)) returns (bytes32 id) {
            ids.push(id);
            active[id] = true;
        } catch {}
    }

    function releaseBatch(uint256 i) external {
        if (ids.length == 0) return;
        bytes32 id = ids[i % ids.length];
        if (!active[id]) return;
        uint256 leaf = leafCtr++;
        bytes32 sigHash = keccak256(abi.encodePacked("sig", leaf));
        bytes32 claimHash = keccak256(abi.encodePacked(hex"00", leaf, id, sigHash));
        pool.setFinal(1, claimHash, true);
        bytes32[] memory inc = new bytes32[](0);
        try escrow.releaseViaBatch(id, 1, leaf, sigHash, inc, 0) {
            active[id] = false;
        } catch {}
    }

    function overcharge(uint256 i) external {
        if (ids.length == 0) return;
        bytes32 id = ids[i % ids.length];
        if (!active[id]) return;
        uint256 charged = uint256(escrow.payments(id).maxPrice) + 1;
        bytes32 digest = keccak256(abi.encode(CHARGE_TAG, block.chainid, address(escrow), id, charged));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(MERCHANT_PK, digest);
        try escrow.proveOvercharge(id, charged, abi.encodePacked(r, s, v)) {
            active[id] = false;
        } catch {}
    }

    function refundExpired(uint256 i) external {
        if (ids.length == 0) return;
        bytes32 id = ids[i % ids.length];
        if (!active[id]) return;
        vm.warp(block.timestamp + 2 days);
        try escrow.refundExpired(id) {
            active[id] = false;
        } catch {}
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }
}

contract EscrowInvariantTest is Test {
    Escrow escrow;
    MockVerifier verifier;
    MockPool pool;
    EscrowHandler handler;

    function setUp() public {
        verifier = new MockVerifier();
        pool = new MockPool();
        escrow = new Escrow(IWotsVerifier(address(verifier)), IAggregationPool(address(pool)), 1 ether);
        handler = new EscrowHandler(escrow, pool);
        targetContract(address(handler));
    }

    /// Every wei the escrow holds is accounted as exactly one active lock or one live bond.
    /// Double release, over-payment or lost refunds would break this equality.
    function invariant_solvent() public view {
        assertEq(address(escrow).balance, escrow.totalLocked() + escrow.totalBonded());
    }
}
