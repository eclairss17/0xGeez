// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {WotsVerifier} from "contracts/WotsVerifier.sol";
import {Escrow} from "contracts/Escrow.sol";
import {AggregationPool} from "contracts/AggregationPool.sol";
import {IWotsVerifier} from "contracts/IWotsVerifier.sol";
import {IAggregationPool} from "contracts/IAggregationPool.sol";
import {Ref} from "./helpers/Ref.sol";

/// Measure 3: gas for every Escrow + AggregationPool function, with controlled inputs, on a local EVM.
/// A real height-6 WOTS+/XMSS tree (64 leaves) backs direct releases; the auth paths are genuine.
contract EscrowPoolGasTest is Test {
    bytes32 constant SEED = keccak256("0xgeez/bench/seed");
    bytes32 constant MASTER = keccak256("0xgeez/bench/master");
    bytes32 constant PRICE_TAG = keccak256("0xgeez/price/v1");
    bytes32 constant SERVED_TAG = keccak256("0xgeez/served/v1");
    bytes32 constant CHARGE_TAG = keccak256("0xgeez/charge/v1");
    uint256 constant H = 6;
    uint256 constant MPK = 0xA11CE; // merchant private key
    string constant OUT = "../results/raw/gas-escrow-pool.csv";

    bytes32[64] leaves;
    WotsVerifier v;
    AggregationPool pool;
    Escrow e;
    address merchant;

    receive() external payable {}

    function setUp() public {
        bytes32[] memory lvl = new bytes32[](64);
        for (uint256 i = 0; i < 64; i++) { leaves[i] = Ref.leafHash(SEED, MASTER, i); lvl[i] = leaves[i]; }
        for (uint256 n = 64; n > 1; n /= 2) for (uint256 i = 0; i < n / 2; i++) lvl[i] = Ref.node(lvl[2*i], lvl[2*i+1]);
        v = new WotsVerifier(SEED, lvl[0], H);
        pool = new AggregationPool(IWotsVerifier(address(v)), 1, 100);
        e = new Escrow(IWotsVerifier(address(v)), IAggregationPool(address(pool)), 1);
        merchant = vm.addr(MPK);
        vm.deal(address(this), 1_000 ether);
        vm.deal(merchant, 1 ether);
    }

    function _path(uint256 leaf) internal view returns (bytes32[] memory p) {
        p = new bytes32[](H);
        bytes32[] memory lvl = new bytes32[](64);
        for (uint256 i = 0; i < 64; i++) lvl[i] = leaves[i];
        uint256 idx = leaf;
        for (uint256 h = 0; h < H; h++) {
            p[h] = lvl[idx ^ 1];
            uint256 n = 64 >> h;
            for (uint256 i = 0; i < n / 2; i++) lvl[i] = Ref.node(lvl[2*i], lvl[2*i+1]);
            idx >>= 1;
        }
    }

    function _priceSig(bytes32 requestDigest, uint256 maxPrice) internal view returns (bytes memory) {
        bytes32 d = keccak256(abi.encode(PRICE_TAG, block.chainid, address(e), merchant, requestDigest, maxPrice));
        (uint8 vv, bytes32 r, bytes32 s) = vm.sign(MPK, d);
        return abi.encodePacked(r, s, vv);
    }

    function _bondMerchant(uint256 amt) internal {
        vm.deal(merchant, amt);
        vm.prank(merchant);
        e.bondMerchant{value: amt}();
    }

    function _row(string memory fn, uint256 i, uint256 gas) internal {
        vm.writeLine(OUT, string.concat(fn, ",", vm.toString(i), ",", vm.toString(gas)));
    }

    /// Lock + direct release in one external call so the big WOTS signature memory is reclaimed each sample.
    function lockAndRelease(uint256 i) external returns (uint256 lockGas, uint256 relGas) {
        bytes32 reqd = keccak256(abi.encodePacked("req", i));
        uint256 maxPrice = 1e18;
        bytes memory psig = _priceSig(reqd, maxPrice);
        uint256 g0 = gasleft();
        bytes32 id = e.lock{value: 1 ether}(merchant, reqd, maxPrice, uint64(block.timestamp + 1 days), psig);
        lockGas = g0 - gasleft();
        bytes32[67] memory wsig = Ref.sign(SEED, MASTER, i, id);
        bytes32[] memory path = _path(i);
        g0 = gasleft();
        e.releaseDirect(id, i, wsig, path);
        relGas = g0 - gasleft();
    }

    function test_escrow_pool_gas() public {
        vm.writeFile(OUT, "fn,i,gas\n");
        uint256 clock = 1_000_000;
        vm.warp(clock);

        // bondMerchant (keep a standing bond for the lock/release loop; locks don't consume it).
        vm.deal(merchant, 100 ether);
        vm.prank(merchant);
        uint256 g0 = gasleft();
        e.bondMerchant{value: 50 ether}();
        _row("bondMerchant", 0, g0 - gasleft());

        // lock + releaseDirect over 40 distinct leaves (digit distribution flows through verifyAndConsume).
        for (uint256 i = 0; i < 40; i++) {
            (uint256 lg, uint256 rg) = this.lockAndRelease(i);
            _row("lock", i, lg);
            _row("releaseDirect", i, rg);
        }

        // pool.bond
        g0 = gasleft();
        pool.bond{value: 10 ether}();
        _row("pool.bond", 0, g0 - gasleft());

        // postBatch + finalize + releaseViaBatch (single-claim batch: claimsRoot == claimHash, empty proof).
        for (uint256 i = 0; i < 5; i++) {
            bytes32 reqd = keccak256(abi.encodePacked("vbreq", i));
            bytes32 id = e.lock{value: 1 ether}(merchant, reqd, 1e18, uint64(clock + 1 days), _priceSig(reqd, 1e18));
            uint256 leaf = 50 + i;
            bytes32 sigHash = keccak256(abi.encodePacked("sig", i));
            bytes32 claimHash = keccak256(abi.encodePacked(hex"00", leaf, id, sigHash));
            g0 = gasleft();
            uint256 batchId = pool.postBatch(claimHash, 1, keccak256("pd"));
            _row("postBatch", i, g0 - gasleft());
            clock += 200;
            vm.warp(clock);
            g0 = gasleft();
            pool.finalize(batchId);
            _row("finalize", i, g0 - gasleft());
            bytes32[] memory empty = new bytes32[](0);
            g0 = gasleft();
            e.releaseViaBatch(id, batchId, leaf, sigHash, empty, 0);
            _row("releaseViaBatch", i, g0 - gasleft());
        }

        // proveSubstitution (I3): merchant-signed served digest != bound request digest. Re-bond each (slash zeroes it).
        for (uint256 i = 0; i < 5; i++) {
            _bondMerchant(1 ether);
            bytes32 reqd = keccak256(abi.encodePacked("subreq", i));
            bytes32 id = e.lock{value: 1 ether}(merchant, reqd, 1e18, uint64(clock + 1 days), _priceSig(reqd, 1e18));
            bytes32 served = keccak256(abi.encodePacked("served", i));
            bytes32 d = keccak256(abi.encode(SERVED_TAG, block.chainid, address(e), id, served));
            (uint8 vv, bytes32 r, bytes32 s) = vm.sign(MPK, d);
            g0 = gasleft();
            e.proveSubstitution(id, served, abi.encodePacked(r, s, vv));
            _row("proveSubstitution", i, g0 - gasleft());
        }

        // proveOvercharge (I2): merchant-signed charged amount above its committed maxPrice.
        for (uint256 i = 0; i < 5; i++) {
            _bondMerchant(1 ether);
            bytes32 reqd = keccak256(abi.encodePacked("ovreq", i));
            bytes32 id = e.lock{value: 1 ether}(merchant, reqd, 1e18, uint64(clock + 1 days), _priceSig(reqd, 1e18));
            uint256 charged = 2e18;
            bytes32 d = keccak256(abi.encode(CHARGE_TAG, block.chainid, address(e), id, charged));
            (uint8 vv, bytes32 r, bytes32 s) = vm.sign(MPK, d);
            g0 = gasleft();
            e.proveOvercharge(id, charged, abi.encodePacked(r, s, vv));
            _row("proveOvercharge", i, g0 - gasleft());
        }

        // refundExpired: lock, pass the deadline, refund to the agent.
        for (uint256 i = 0; i < 5; i++) {
            _bondMerchant(1 ether);
            bytes32 reqd = keccak256(abi.encodePacked("exreq", i));
            bytes32 id = e.lock{value: 1 ether}(merchant, reqd, 1e18, uint64(clock + 1 days), _priceSig(reqd, 1e18));
            clock += 2 days;
            vm.warp(clock);
            g0 = gasleft();
            e.refundExpired(id);
            _row("refundExpired", i, g0 - gasleft());
        }

        // challenge: a batch whose single committed signature is invalid (all-zero sig) -> aggregator slashed.
        for (uint256 i = 0; i < 5; i++) {
            pool.bond{value: 1 ether}();
            uint256 leaf = i;
            bytes32 message = keccak256(abi.encodePacked("cmsg", i));
            bytes32[67] memory zero;
            bytes32[] memory path = _path(leaf);
            bytes32 sigHash = keccak256(abi.encodePacked(zero, path));
            bytes32 claimHash = keccak256(abi.encodePacked(hex"00", leaf, message, sigHash));
            uint256 batchId = pool.postBatch(claimHash, 1, keccak256("pd"));
            bytes memory claim = abi.encode(leaf, message, sigHash);
            bytes memory signature = abi.encode(zero, path);
            bytes32[] memory empty = new bytes32[](0);
            g0 = gasleft();
            pool.challenge(batchId, 0, claim, empty, signature);
            _row("challenge", i, g0 - gasleft());
        }
    }
}
