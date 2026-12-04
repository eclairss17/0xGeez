// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {Escrow} from "../src/Escrow.sol";
import {IEscrow} from "../src/IEscrow.sol";
import {IWotsVerifier} from "../src/IWotsVerifier.sol";
import {IAggregationPool} from "../src/IAggregationPool.sol";
import {WotsVerifier} from "../src/WotsVerifier.sol";
import {MockVerifier, MockPool} from "./mocks/Mocks.sol";

contract EscrowUnitTest is Test {
    bytes32 constant PRICE_TAG = keccak256("0xgeez/price/v1");
    bytes32 constant SERVED_TAG = keccak256("0xgeez/served/v1");
    bytes32 constant CHARGE_TAG = keccak256("0xgeez/charge/v1");

    Escrow escrow;
    MockVerifier verifier;
    MockPool pool;

    uint256 constant MERCHANT_PK = 1;
    address merchant;
    address agent = address(0xA6E5);
    bytes32 requestDigest = keccak256("req/x");
    uint256 maxPrice = 1000;
    uint64 deadline = uint64(block.timestamp + 1 days);

    function setUp() public {
        verifier = new MockVerifier();
        pool = new MockPool();
        escrow = new Escrow(IWotsVerifier(address(verifier)), IAggregationPool(address(pool)), 1 ether);
        merchant = vm.addr(MERCHANT_PK);
        vm.deal(agent, 100 ether);
        vm.deal(merchant, 100 ether);
    }

    function _priceSig(bytes32 rd, uint256 mp) internal view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encode(PRICE_TAG, block.chainid, address(escrow), merchant, rd, mp));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(MERCHANT_PK, digest);
        return abi.encodePacked(r, s, v);
    }

    function _bondAndLock() internal returns (bytes32 id) {
        vm.prank(merchant);
        escrow.bondMerchant{value: 2 ether}();
        vm.prank(agent);
        id = escrow.lock{value: 1 ether}(merchant, requestDigest, maxPrice, deadline, _priceSig(requestDigest, maxPrice));
    }

    function test_lock_requiresMerchantBond() public {
        vm.prank(agent);
        vm.expectRevert(Escrow.InsufficientBond.selector);
        escrow.lock{value: 1 ether}(merchant, requestDigest, maxPrice, deadline, _priceSig(requestDigest, maxPrice));
    }

    function test_lock_rejectsBadPriceSig() public {
        vm.prank(merchant);
        escrow.bondMerchant{value: 2 ether}();
        bytes32 digest = keccak256(abi.encode(PRICE_TAG, block.chainid, address(escrow), merchant, requestDigest, maxPrice));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(uint256(2), digest); // wrong signer
        vm.prank(agent);
        vm.expectRevert(Escrow.NotMerchantSig.selector);
        escrow.lock{value: 1 ether}(merchant, requestDigest, maxPrice, deadline, abi.encodePacked(r, s, v));
    }

    function test_proveSubstitution_refundsAndSlashes() public {
        bytes32 id = _bondAndLock();
        uint256 agentBefore = agent.balance;
        bytes32 served = keccak256("req/other"); // merchant served the wrong resource
        bytes32 digest = keccak256(abi.encode(SERVED_TAG, block.chainid, address(escrow), id, served));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(MERCHANT_PK, digest);
        escrow.proveSubstitution(id, served, abi.encodePacked(r, s, v));
        // agent refunded escrow (1 ether) + slashed bond (2 ether)
        assertEq(agent.balance, agentBefore + 3 ether);
        assertEq(escrow.bondOf(merchant), 0);
        assertEq(uint8(escrow.payments(id).state), uint8(IEscrow.State.Refunded));
    }

    function test_substitution_rejectsHonestServe() public {
        bytes32 id = _bondAndLock();
        bytes32 digest = keccak256(abi.encode(SERVED_TAG, block.chainid, address(escrow), id, requestDigest));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(MERCHANT_PK, digest);
        vm.expectRevert(Escrow.NoFraud.selector);
        escrow.proveSubstitution(id, requestDigest, abi.encodePacked(r, s, v));
    }

    function test_proveOvercharge_refundsAndSlashes() public {
        bytes32 id = _bondAndLock();
        uint256 agentBefore = agent.balance;
        uint256 charged = maxPrice + 1;
        bytes32 digest = keccak256(abi.encode(CHARGE_TAG, block.chainid, address(escrow), id, charged));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(MERCHANT_PK, digest);
        escrow.proveOvercharge(id, charged, abi.encodePacked(r, s, v));
        assertEq(agent.balance, agentBefore + 3 ether);
        assertEq(uint8(escrow.payments(id).state), uint8(IEscrow.State.Refunded));
    }

    function test_overcharge_rejectsWithinCommitment() public {
        bytes32 id = _bondAndLock();
        bytes32 digest = keccak256(abi.encode(CHARGE_TAG, block.chainid, address(escrow), id, maxPrice));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(MERCHANT_PK, digest);
        vm.expectRevert(Escrow.NoFraud.selector);
        escrow.proveOvercharge(id, maxPrice, abi.encodePacked(r, s, v));
    }

    function test_refundExpired() public {
        bytes32 id = _bondAndLock();
        uint256 agentBefore = agent.balance;
        vm.warp(block.timestamp + 2 days);
        escrow.refundExpired(id);
        assertEq(agent.balance, agentBefore + 1 ether);
        assertEq(uint8(escrow.payments(id).state), uint8(IEscrow.State.Refunded));
    }

    function test_refundExpired_beforeDeadlineReverts() public {
        bytes32 id = _bondAndLock();
        vm.expectRevert(Escrow.NotExpired.selector);
        escrow.refundExpired(id);
    }

    function test_releaseViaBatch_final() public {
        bytes32 id = _bondAndLock();
        uint256 leaf = 7;
        bytes32 sigHash = keccak256("sig");
        bytes32 claimHash = keccak256(abi.encodePacked(hex"00", leaf, id, sigHash));
        pool.setFinal(3, claimHash, true);
        uint256 merchantBefore = merchant.balance;
        bytes32[] memory inclusion = new bytes32[](0);
        escrow.releaseViaBatch(id, 3, leaf, sigHash, inclusion, 0);
        assertEq(merchant.balance, merchantBefore + 1 ether);
        assertEq(uint8(escrow.payments(id).state), uint8(IEscrow.State.Released));
    }

    function test_releaseViaBatch_notFinalReverts() public {
        bytes32 id = _bondAndLock();
        bytes32[] memory inclusion = new bytes32[](0);
        vm.expectRevert(Escrow.ClaimNotFinal.selector);
        escrow.releaseViaBatch(id, 3, 7, keccak256("sig"), inclusion, 0);
    }

    function test_noDoubleRelease() public {
        bytes32 id = _bondAndLock();
        uint256 leaf = 7;
        bytes32 sigHash = keccak256("sig");
        bytes32 claimHash = keccak256(abi.encodePacked(hex"00", leaf, id, sigHash));
        pool.setFinal(3, claimHash, true);
        bytes32[] memory inclusion = new bytes32[](0);
        escrow.releaseViaBatch(id, 3, leaf, sigHash, inclusion, 0);
        vm.expectRevert(Escrow.BadState.selector);
        escrow.releaseViaBatch(id, 3, leaf, sigHash, inclusion, 0);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(Escrow.BadState.selector);
        escrow.refundExpired(id);
    }
}

/// Real cross-language release: a WOTS+ signature produced by the TypeScript agent over the on-chain
/// payment id releases the escrow through the genuine WotsVerifier.
contract EscrowRealWotsTest is Test {
    bytes32 constant PRICE_TAG = keccak256("0xgeez/price/v1");
    uint256 constant MERCHANT_PK = 1;

    function test_releaseDirect_withTypeScriptSignature() public {
        string memory j = vm.readFile("./test/fixtures/escrow-vectors.json");
        WotsVerifier v =
            new WotsVerifier(vm.parseJsonBytes32(j, ".seed"), vm.parseJsonBytes32(j, ".root"), vm.parseJsonUint(j, ".height"));
        MockPool pool = new MockPool();
        Escrow escrow = new Escrow(v, pool, 0);

        address agent = vm.parseJsonAddress(j, ".agent");
        address merchant = vm.parseJsonAddress(j, ".merchant");
        bytes32 requestDigest = vm.parseJsonBytes32(j, ".requestDigest");
        uint256 maxPrice = vm.parseJsonUint(j, ".maxPrice");
        uint64 deadline = uint64(vm.parseJsonUint(j, ".deadline"));
        bytes32 expectId = vm.parseJsonBytes32(j, ".id");
        uint256 leaf = vm.parseJsonUint(j, ".leaf");

        assertEq(merchant, vm.addr(MERCHANT_PK));
        bytes32 priceDigest = keccak256(abi.encode(PRICE_TAG, block.chainid, address(escrow), merchant, requestDigest, maxPrice));
        (uint8 pv, bytes32 pr, bytes32 ps) = vm.sign(MERCHANT_PK, priceDigest);

        vm.deal(agent, 10 ether);
        vm.prank(agent);
        bytes32 id = escrow.lock{value: 1 ether}(merchant, requestDigest, maxPrice, deadline, abi.encodePacked(pr, ps, pv));
        assertEq(id, expectId, "on-chain id must match precomputed fixture id");

        bytes32[] memory sArr = vm.parseJsonBytes32Array(j, ".sig");
        bytes32[67] memory sig;
        for (uint256 c = 0; c < 67; c++) sig[c] = sArr[c];
        bytes32[] memory path = vm.parseJsonBytes32Array(j, ".path");

        uint256 merchantBefore = merchant.balance;
        escrow.releaseDirect(id, leaf, sig, path);
        assertEq(merchant.balance, merchantBefore + 1 ether);
        assertEq(uint8(escrow.payments(id).state), uint8(IEscrow.State.Released));
        assertTrue(v.isUsed(leaf));
    }
}
