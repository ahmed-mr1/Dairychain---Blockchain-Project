// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";

/**
 * @title S6 - Certification
 * @notice A certification body issues certificates (for example HALAL or ORGANIC) to
 *         farms, feed suppliers and processors. A product carries a label only if every
 *         company in its chain holds a valid certificate of that type.
 */
contract Certification is DairyModule {
    struct Certificate {
        bytes32 documentHash;
        uint256 validUntil;
        address issuer;
        bool revoked;
    }

    // holder => certificate type => certificate
    mapping(address => mapping(bytes32 => Certificate)) private certificates;

    event CertificateIssued(address indexed holder, bytes32 indexed certType, uint256 validUntil, bytes32 documentHash);
    event CertificateRevoked(address indexed holder, bytes32 indexed certType);

    constructor(DairyRegistry _registry) DairyModule(_registry) {}

    function issueCertificate(address holder, bytes32 certType, bytes32 documentHash, uint256 validUntil)
        external onlyRole(registry.CERTIFIER_ROLE())
    {
        if (holder == address(0) || documentHash == bytes32(0) || validUntil <= block.timestamp) revert InvalidInput();
        certificates[holder][certType] = Certificate(documentHash, validUntil, msg.sender, false);
        emit CertificateIssued(holder, certType, validUntil, documentHash);
    }

    function revokeCertificate(address holder, bytes32 certType) external onlyRole(registry.CERTIFIER_ROLE()) {
        certificates[holder][certType].revoked = true;
        emit CertificateRevoked(holder, certType);
    }

    function isCertified(address holder, bytes32 certType) public view returns (bool) {
        Certificate memory c = certificates[holder][certType];
        return !c.revoked && c.validUntil >= block.timestamp;
    }

    function getCertificate(address holder, bytes32 certType) external view returns (Certificate memory) {
        return certificates[holder][certType];
    }

    /// Checks the whole chain of a batch: every feed supplier, farm and processor
    /// involved must be certified. Returns the first batch whose producer is not.
    function checkBatch(uint256 batchId, bytes32 certType)
        external view exists(batchId) returns (bool ok, uint256 failingBatch)
    {
        uint256[] memory ids = registry.traceBack(batchId);
        for (uint256 i = 0; i < ids.length; i++) {
            DairyRegistry.Batch memory b = _batch(ids[i]);
            if (b.kind == DairyRegistry.Kind.TANK) continue;
            if (!isCertified(b.creator, certType)) return (false, ids[i]);
        }
        return (true, 0);
    }
}
