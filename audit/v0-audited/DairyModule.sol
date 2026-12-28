// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyRegistry.sol";

/**
 * @title DairyModule - common base of the three business smart contracts (S1, S2, S3)
 * @notice Gives each contract a link to the shared DairyRegistry, a role check and the
 *         error names used when a rule is broken.
 */
abstract contract DairyModule {
    DairyRegistry public immutable registry;

    // Errors shared by S1, S2, S3 (a transaction that breaks a rule is reverted with one of these)
    error AccessControlUnauthorizedAccount(address account, bytes32 neededRole);
    error NotCustodian(uint256 id);
    error NotPendingReceiver(uint256 id);
    error InvalidStatus(uint256 id, DairyRegistry.Status current);
    error WrongKind(uint256 id);
    error FarmNotCertified(address farmer);
    error ReceiverNotParticipant(address to);
    error HandoverInProgress(uint256 id);
    error InsufficientMilk(uint256 tankId, uint256 requested, uint256 remaining);
    error BatchExpired(uint256 id);
    error InvalidInput();

    constructor(DairyRegistry _registry) {
        registry = _registry;
    }

    /// The caller (msg.sender = the signer of the transaction) must hold `role` in the registry.
    modifier onlyRole(bytes32 role) {
        if (!registry.hasRole(role, msg.sender)) revert AccessControlUnauthorizedAccount(msg.sender, role);
        _;
    }

    modifier exists(uint256 id) {
        if (id == 0 || id > registry.batchCount()) revert DairyRegistry.UnknownBatch(id);
        _;
    }

    function _batch(uint256 id) internal view returns (DairyRegistry.Batch memory) {
        return registry.getBatch(id);
    }
}
