// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";

/**
 * @title S3 - ProductionRecall
 * @notice Processing and food safety: the processor turns tank milk into product batches,
 *         and the inspector recalls a batch together with everything made from it.
 */
contract ProductionRecall is DairyModule {
    event RecallTriggered(uint256 indexed rootId, bytes32 reasonHash, uint256 affectedCount);

    constructor(DairyRegistry _registry) DairyModule(_registry) {}

    /// Processor turns milk from a tank it holds into a product batch. The contract checks that
    /// the processor never uses more milk than the tank actually contains (anti-dilution rule).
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

    /// Recall a batch AND every batch derived from it (all descendants), in one transaction.
    /// Batches already Rejected are skipped (they never entered the chain).
    function triggerRecall(uint256 rootId, bytes32 reasonHash)
        external onlyRole(registry.INSPECTOR_ROLE()) exists(rootId) returns (uint256 affected)
    {
        uint256[] memory ids = registry.traceForward(rootId);
        for (uint256 i = 0; i < ids.length; i++) {
            uint256 id = ids[i];
            DairyRegistry.Status s = _batch(id).status;
            if (s == DairyRegistry.Status.Recalled || s == DairyRegistry.Status.Rejected) continue;
            registry.setStatus(id, DairyRegistry.Status.Recalled);
            registry.log(id, DairyRegistry.Action.Recalled, msg.sender, reasonHash);
            affected++;
        }
        emit RecallTriggered(rootId, reasonHash, affected);
    }
}
