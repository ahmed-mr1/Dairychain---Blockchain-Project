// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";

/**
 * @title S1 - MilkCollection
 * @notice From the farm to the collection centre:
 *         farm certification (inspector), milk delivery (farmer),
 *         quality test (centre), pooling of lots into a tank (centre).
 */
contract MilkCollection is DairyModule {
    constructor(DairyRegistry _registry) DairyModule(_registry) {}

    /// Inspector registers a farm's health/compliance certificate (hash of the vet document).
    function certifyFarm(address farmer, bytes32 certHash) external onlyRole(registry.INSPECTOR_ROLE()) {
        if (!registry.hasRole(registry.FARMER_ROLE(), farmer) || certHash == bytes32(0)) revert InvalidInput();
        registry.setFarmCertificate(farmer, certHash);
    }

    /// Farmer declares a milk delivery to a collection centre. The lot stays "Pending" until
    /// the centre tests it, so the farmer's claim and the centre's test are signed by two parties.
    function deliverMilkLot(uint256 litres, address centre)
        external onlyRole(registry.FARMER_ROLE()) returns (uint256 id)
    {
        if (registry.farmCertificate(msg.sender) == bytes32(0)) revert FarmNotCertified(msg.sender);
        if (litres == 0 || !registry.hasRole(registry.CENTRE_ROLE(), centre)) revert InvalidInput();

        id = registry.createBatch(DairyRegistry.Kind.MILK_LOT, "RAW_MILK", litres, 0, msg.sender);
        registry.setStatus(id, DairyRegistry.Status.Pending);
        registry.setPendingCustodian(id, centre);
        registry.log(id, DairyRegistry.Action.Delivered, msg.sender, bytes32(uint256(uint160(centre))));
    }

    /// Centre records the quality test result. Written ONCE: it can never be changed later,
    /// which settles quality-payment disputes between farmers and buyers.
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

    /// Centre pools several accepted lots into one tank. Lots become "Consumed" and the tank
    /// remembers them as parents (lineage).
    function poolIntoTank(uint256[] calldata lotIds)
        external onlyRole(registry.CENTRE_ROLE()) returns (uint256 tankId)
    {
        if (lotIds.length == 0) revert InvalidInput();
        uint256 total;
        for (uint256 i = 0; i < lotIds.length; i++) {
            uint256 lid = lotIds[i];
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
}
