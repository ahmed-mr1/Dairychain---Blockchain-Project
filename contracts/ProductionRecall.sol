// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";
import "./MilkCollection.sol";

/**
 * @title S3 - ProductionRecall
 * @notice Production of product batches, recall of a batch and everything made from it,
 *         and recall of all milk delivered by an infected herd.
 */
contract ProductionRecall is DairyModule {
    MilkCollection public immutable milkCollection;

    event RecallTriggered(uint256 indexed rootId, bytes32 reasonHash, uint256 affectedCount);
    event HerdRecallTriggered(uint256 indexed herdId, uint256 since, bytes32 reasonHash, uint256 affectedCount);

    constructor(DairyRegistry _registry, MilkCollection _milkCollection) DairyModule(_registry) {
        milkCollection = _milkCollection;
    }

    /// Processor turns milk from a tank it holds into a product batch.
    function produceProductBatch(
        uint256 tankId,
        string calldata productType,
        uint256 milkUsedLitres,
        uint256 units,
        uint256 expiry
    ) external onlyRole(registry.PROCESSOR_ROLE()) exists(tankId) returns (uint256 id) {
        DairyRegistry.Batch memory tank = _batch(tankId);
        if (tank.custodian != msg.sender) revert NotCustodian(tankId);
        if (tank.kind != DairyRegistry.Kind.TANK) revert WrongKind(tankId);
        if (tank.status != DairyRegistry.Status.Active) revert InvalidStatus(tankId, tank.status);
        if (tank.pendingCustodian != address(0)) revert HandoverInProgress(tankId);
        if (milkUsedLitres == 0 || units == 0 || expiry <= block.timestamp) revert InvalidInput();
        if (milkUsedLitres > tank.remaining) revert InsufficientMilk(tankId, milkUsedLitres, tank.remaining);

        uint256 left = tank.remaining - milkUsedLitres;
        registry.setRemaining(tankId, left);

        id = registry.createBatch(DairyRegistry.Kind.PRODUCT, productType, units, expiry, msg.sender);
        registry.link(tankId, id);

        registry.log(tankId, DairyRegistry.Action.Produced, msg.sender, bytes32(id));
        registry.log(id, DairyRegistry.Action.Produced, msg.sender, bytes32(milkUsedLitres));
        if (left == 0) registry.setStatus(tankId, DairyRegistry.Status.Consumed);
    }

    /// Recall a batch (feed lot, milk lot, tank or product) and everything made from it.
    function triggerRecall(uint256 rootId, bytes32 reasonHash)
        external onlyRole(registry.INSPECTOR_ROLE()) exists(rootId) returns (uint256 affected)
    {
        affected = _recall(rootId, reasonHash);
        emit RecallTriggered(rootId, reasonHash, affected);
    }

    /// Recall every milk lot delivered by a herd since a given time (disease outbreak),
    /// with everything made from those lots.
    function recallHerdLots(uint256 herdId, uint256 since, bytes32 reasonHash)
        external onlyRole(registry.INSPECTOR_ROLE()) returns (uint256 affected)
    {
        uint256[] memory lots = milkCollection.getLotsOfHerd(herdId);
        for (uint256 i = 0; i < lots.length; i++) {
            if (_batch(lots[i]).createdAt >= since) affected += _recall(lots[i], reasonHash);
        }
        emit HerdRecallTriggered(herdId, since, reasonHash, affected);
    }

    function _recall(uint256 rootId, bytes32 reasonHash) internal returns (uint256 affected) {
        uint256[] memory ids = registry.traceForward(rootId);
        for (uint256 i = 0; i < ids.length; i++) {
            DairyRegistry.Status s = _batch(ids[i]).status;
            if (s == DairyRegistry.Status.Recalled || s == DairyRegistry.Status.Rejected) continue;
            registry.setStatus(ids[i], DairyRegistry.Status.Recalled);
            registry.log(ids[i], DairyRegistry.Action.Recalled, msg.sender, reasonHash);
            affected++;
        }
    }
}
