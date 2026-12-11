// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";

/**
 * @title S2 - ColdChain
 * @notice Custody and cold chain for every batch (milk lots, tanks, products):
 *         two-signature handovers between members, and temperature-breach reports.
 */
contract ColdChain is DairyModule {
    event TemperatureBreachReported(uint256 indexed id, address indexed reporter, int256 maxTempTenths, bytes32 evidenceHash);

    constructor(DairyRegistry _registry) DairyModule(_registry) {}

    /// Step 1 of a two-signature handover: the current custodian names the receiver.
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

    /// Step 2: the receiver confirms it physically received the batch.
    /// The batch must still be Active (e.g. not recalled while in transit).
    function acceptHandover(uint256 id) external exists(id) {
        DairyRegistry.Batch memory b = _batch(id);
        if (b.pendingCustodian != msg.sender) revert NotPendingReceiver(id);
        if (b.status != DairyRegistry.Status.Active) revert InvalidStatus(id, b.status);

        registry.setCustodian(id, msg.sender);
        registry.log(id, DairyRegistry.Action.HandoverAccepted, msg.sender, bytes32(uint256(uint160(b.custodian))));
    }

    /// Cold-chain violation, reported by the current holder OR by the receiver of an
    /// in-progress handover. The report is permanent and the batch is quarantined.
    function reportTemperatureBreach(uint256 id, int256 maxTempTenths, bytes32 evidenceHash) external exists(id) {
        DairyRegistry.Batch memory b = _batch(id);
        if (b.custodian != msg.sender && b.pendingCustodian != msg.sender) revert NotCustodian(id);
        if (b.status != DairyRegistry.Status.Active) revert InvalidStatus(id, b.status);

        registry.setStatus(id, DairyRegistry.Status.Quarantined);
        registry.log(id, DairyRegistry.Action.TemperatureBreach, msg.sender, evidenceHash);
        emit TemperatureBreachReported(id, msg.sender, maxTempTenths, evidenceHash);
    }

    function _isParticipant(address a) internal view returns (bool) {
        return registry.hasRole(registry.CENTRE_ROLE(), a) || registry.hasRole(registry.TRANSPORTER_ROLE(), a) ||
               registry.hasRole(registry.PROCESSOR_ROLE(), a) || registry.hasRole(registry.RETAILER_ROLE(), a);
    }
}
