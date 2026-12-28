// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";

/**
 * @title S2 - ColdChain
 * @notice Custody of every batch (feed lots, milk, tanks, products): two-signature
 *         handovers between members, and temperature-breach reports.
 */
contract ColdChain is DairyModule {
    event TemperatureBreachReported(uint256 indexed id, address indexed reporter, int256 maxTempTenths, bytes32 evidenceHash);

    constructor(DairyRegistry _registry) DairyModule(_registry) {}

    /// Step 1: the holder names the receiver.
    function initiateHandover(uint256 id, address to) external exists(id) {
        DairyRegistry.Batch memory b = _batch(id);
        if (b.custodian != msg.sender) revert NotCustodian(id);
        if (b.status != DairyRegistry.Status.Active) revert InvalidStatus(id, b.status);
        if (b.pendingCustodian != address(0)) revert HandoverInProgress(id);
        if (b.expiry != 0 && block.timestamp > b.expiry) revert BatchExpired(id);
        if (!_isParticipant(to) || to == msg.sender) revert ReceiverNotParticipant(to);

        registry.setPendingCustodian(id, to);
        registry.log(id, DairyRegistry.Action.HandoverInitiated, msg.sender, bytes32(uint256(uint160(to))));
    }

    /// The holder cancels a handover that the receiver has not accepted.
    function cancelHandover(uint256 id) external exists(id) {
        DairyRegistry.Batch memory b = _batch(id);
        if (b.custodian != msg.sender) revert NotCustodian(id);
        if (b.status != DairyRegistry.Status.Active) revert InvalidStatus(id, b.status);
        if (b.pendingCustodian == address(0)) revert InvalidInput();
        registry.setPendingCustodian(id, address(0));
    }

    /// Step 2: the receiver confirms it received the batch.
    function acceptHandover(uint256 id) external exists(id) {
        DairyRegistry.Batch memory b = _batch(id);
        if (b.pendingCustodian != msg.sender) revert NotPendingReceiver(id);
        if (b.status != DairyRegistry.Status.Active) revert InvalidStatus(id, b.status);
        // Audit fix T3: an expired batch cannot be accepted
        if (b.expiry != 0 && block.timestamp > b.expiry) revert BatchExpired(id);

        registry.setCustodian(id, msg.sender);
        registry.log(id, DairyRegistry.Action.HandoverAccepted, msg.sender, bytes32(uint256(uint160(b.custodian))));
    }

    /// The holder reports a cold-chain breach. The batch is quarantined permanently.
    function reportTemperatureBreach(uint256 id, int256 maxTempTenths, bytes32 evidenceHash) external exists(id) {
        DairyRegistry.Batch memory b = _batch(id);
        // Audit fix T4: only the holder can report (no sabotage by a receiver)
        if (b.custodian != msg.sender) revert NotCustodian(id);
        if (b.status != DairyRegistry.Status.Active) revert InvalidStatus(id, b.status);

        registry.setStatus(id, DairyRegistry.Status.Quarantined);
        registry.log(id, DairyRegistry.Action.TemperatureBreach, msg.sender, evidenceHash);
        emit TemperatureBreachReported(id, msg.sender, maxTempTenths, evidenceHash);
    }

    function _isParticipant(address a) internal view returns (bool) {
        return registry.hasRole(registry.FARMER_ROLE(), a) || registry.hasRole(registry.CENTRE_ROLE(), a) ||
               registry.hasRole(registry.TRANSPORTER_ROLE(), a) || registry.hasRole(registry.PROCESSOR_ROLE(), a) ||
               registry.hasRole(registry.RETAILER_ROLE(), a);
    }
}
