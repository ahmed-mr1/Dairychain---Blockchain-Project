// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";
import "./FarmHealth.sol";

/**
 * @title S1 - MilkCollection
 * @notice From the farm to the collection centre: farm certification, milk delivery
 *         (with the herd and the feed lots used), quality test and pooling into tanks.
 */
contract MilkCollection is DairyModule {
    FarmHealth public immutable farmHealth;

    mapping(uint256 => uint256) public herdOfLot;
    mapping(uint256 => uint256[]) private lotsOfHerd;

    error HerdNotOwned(uint256 herdId);
    error HerdInfected(uint256 herdId);
    error WithdrawalPeriod(uint256 herdId, uint256 until);

    constructor(DairyRegistry _registry, FarmHealth _farmHealth) DairyModule(_registry) {
        farmHealth = _farmHealth;
    }

    /// Inspector registers a farm's health certificate (hash of the document).
    function certifyFarm(address farmer, bytes32 certHash) external onlyRole(registry.INSPECTOR_ROLE()) {
        if (!registry.hasRole(registry.FARMER_ROLE(), farmer) || certHash == bytes32(0)) revert InvalidInput();
        registry.setFarmCertificate(farmer, certHash);
    }

    /// Farmer declares a milk delivery from one herd, fed with the given feed lots.
    /// Refused if the herd is under a withdrawal period or infected, or if a feed lot
    /// was recalled.
    function deliverMilkLot(uint256 litres, address centre, uint256 herdId, uint256[] calldata feedLotIds, uint256[] calldata feedKg)
        external onlyRole(registry.FARMER_ROLE()) returns (uint256 id)
    {
        if (registry.farmCertificate(msg.sender) == bytes32(0)) revert FarmNotCertified(msg.sender);
        if (litres == 0 || !registry.hasRole(registry.CENTRE_ROLE(), centre)) revert InvalidInput();

        FarmHealth.Herd memory herd = farmHealth.getHerd(herdId);
        if (herd.farm != msg.sender) revert HerdNotOwned(herdId);
        if (herd.infected) revert HerdInfected(herdId);
        if (block.timestamp < herd.withdrawalUntil) revert WithdrawalPeriod(herdId, herd.withdrawalUntil);

        if (feedKg.length != feedLotIds.length) revert InvalidInput();
        for (uint256 i = 0; i < feedLotIds.length; i++) {
            uint256 fid = feedLotIds[i];
            for (uint256 j = 0; j < i; j++) {
                if (feedLotIds[j] == fid) revert InvalidInput();
            }
            if (fid == 0 || fid > registry.batchCount()) revert DairyRegistry.UnknownBatch(fid);
            DairyRegistry.Batch memory feed = _batch(fid);
            if (feed.kind != DairyRegistry.Kind.FEED_LOT) revert WrongKind(fid);
            if (feed.custodian != msg.sender) revert NotCustodian(fid);
            if (feed.status != DairyRegistry.Status.Active) revert InvalidStatus(fid, feed.status);
            if (feedKg[i] == 0 || feedKg[i] > feed.remaining) revert InvalidInput(); // cannot use more feed than delivered
        }

        id = registry.createBatch(DairyRegistry.Kind.MILK_LOT, "RAW_MILK", litres, 0, msg.sender);
        registry.setStatus(id, DairyRegistry.Status.Pending);
        registry.setPendingCustodian(id, centre);
        registry.log(id, DairyRegistry.Action.Delivered, msg.sender, bytes32(herdId));

        for (uint256 i = 0; i < feedLotIds.length; i++) {
            registry.setRemaining(feedLotIds[i], _batch(feedLotIds[i]).remaining - feedKg[i]);
            registry.link(feedLotIds[i], id);
            registry.log(feedLotIds[i], DairyRegistry.Action.FeedUsed, msg.sender, bytes32(id));
        }
        herdOfLot[id] = herdId;
        lotsOfHerd[herdId].push(id);
    }

    /// Centre records the quality test. Written once, never changed.
    function recordQualityTest(uint256 lotId, bool passed, bytes32 reportHash)
        external onlyRole(registry.CENTRE_ROLE()) exists(lotId)
    {
        DairyRegistry.Batch memory b = _batch(lotId);
        if (b.kind != DairyRegistry.Kind.MILK_LOT) revert WrongKind(lotId);
        if (b.status != DairyRegistry.Status.Pending) revert InvalidStatus(lotId, b.status);
        if (b.pendingCustodian != msg.sender) revert NotPendingReceiver(lotId);
        if (reportHash == bytes32(0)) revert InvalidInput();

        registry.setQualityHash(lotId, reportHash);
        registry.setCustodian(lotId, msg.sender);
        registry.setStatus(lotId, passed ? DairyRegistry.Status.Active : DairyRegistry.Status.Rejected);
        registry.log(lotId, passed ? DairyRegistry.Action.TestPassed : DairyRegistry.Action.TestFailed, msg.sender, reportHash);
    }

    /// Centre pools accepted lots into one tank.
    function poolIntoTank(uint256[] calldata lotIds)
        external onlyRole(registry.CENTRE_ROLE()) returns (uint256 tankId)
    {
        if (lotIds.length == 0) revert InvalidInput();
        uint256 total;
        for (uint256 i = 0; i < lotIds.length; i++) {
            uint256 lid = lotIds[i];
            // Audit fix T1: the same lot cannot be listed twice
            for (uint256 j = 0; j < i; j++) {
                if (lotIds[j] == lid) revert InvalidInput();
            }
            if (lid == 0 || lid > registry.batchCount()) revert DairyRegistry.UnknownBatch(lid);
            DairyRegistry.Batch memory lot = _batch(lid);
            if (lot.kind != DairyRegistry.Kind.MILK_LOT) revert WrongKind(lid);
            if (lot.custodian != msg.sender) revert NotCustodian(lid);
            if (lot.status != DairyRegistry.Status.Active) revert InvalidStatus(lid, lot.status);
            total += lot.quantity;
        }

        tankId = registry.createBatch(DairyRegistry.Kind.TANK, "RAW_MILK", total, 0, msg.sender);
        registry.setRemaining(tankId, total);

        for (uint256 i = 0; i < lotIds.length; i++) {
            uint256 lid = lotIds[i];
            registry.link(lid, tankId);
            registry.setStatus(lid, DairyRegistry.Status.Consumed);
            registry.log(lid, DairyRegistry.Action.Pooled, msg.sender, bytes32(tankId));
        }
        registry.log(tankId, DairyRegistry.Action.Pooled, msg.sender, bytes32(lotIds.length));
    }

    function getLotsOfHerd(uint256 herdId) external view returns (uint256[] memory) {
        return lotsOfHerd[herdId];
    }
}
