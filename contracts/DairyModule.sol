// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyRegistry.sol";

/// Common base of the business contracts: link to the registry, role check, errors.
abstract contract DairyModule {
    DairyRegistry public immutable registry;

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
