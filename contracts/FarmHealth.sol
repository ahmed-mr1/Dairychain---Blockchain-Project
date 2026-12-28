// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";

/**
 * @title S4 - FarmHealth
 * @notice Herd registry, veterinary treatments (with withdrawal periods) and disease tests.
 *         MilkCollection asks this contract whether a herd may deliver milk.
 */
contract FarmHealth is DairyModule {
    enum RecordType { Treatment, DiseaseTest }

    struct Herd {
        uint256 id;
        address farm;
        uint256 animals;
        string species;
        uint256 withdrawalUntil; // no milk delivery before this time (antibiotic residues)
        bool infected;           // set by a positive disease test
        uint256 infectedSince;
    }

    struct HealthRecord {
        RecordType recordType;
        address vet;
        uint256 timestamp;
        bool positive;           // disease tests only
        uint256 withdrawalDays;  // treatments only
        bytes32 documentHash;    // prescription or lab report
    }

    uint256 public herdCount;
    mapping(uint256 => Herd) private herds;
    mapping(uint256 => HealthRecord[]) private records;

    event HerdRegistered(uint256 indexed herdId, address indexed farm, uint256 animals, string species);
    event TreatmentRecorded(uint256 indexed herdId, address indexed vet, uint256 withdrawalUntil, bytes32 prescriptionHash);
    event DiseaseTestRecorded(uint256 indexed herdId, address indexed vet, bool positive, bytes32 reportHash);

    error UnknownHerd(uint256 herdId);

    constructor(DairyRegistry _registry) DairyModule(_registry) {}

    modifier herdExists(uint256 herdId) {
        if (herdId == 0 || herdId > herdCount) revert UnknownHerd(herdId);
        _;
    }

    /// A certified farm registers one of its herds.
    function registerHerd(uint256 animals, string calldata species)
        external onlyRole(registry.FARMER_ROLE()) returns (uint256 herdId)
    {
        if (registry.farmCertificate(msg.sender) == bytes32(0)) revert FarmNotCertified(msg.sender);
        if (animals == 0) revert InvalidInput();
        herdId = ++herdCount;
        herds[herdId] = Herd(herdId, msg.sender, animals, species, 0, false, 0);
        emit HerdRegistered(herdId, msg.sender, animals, species);
    }

    /// A vet records an antibiotic treatment. Milk from the herd is refused until the
    /// withdrawal period ends.
    function recordTreatment(uint256 herdId, uint256 withdrawalDays, bytes32 prescriptionHash)
        external onlyRole(registry.VET_ROLE()) herdExists(herdId)
    {
        if (prescriptionHash == bytes32(0)) revert InvalidInput();
        uint256 until = block.timestamp + withdrawalDays * 1 days;
        if (until > herds[herdId].withdrawalUntil) herds[herdId].withdrawalUntil = until;
        records[herdId].push(HealthRecord(RecordType.Treatment, msg.sender, block.timestamp, false, withdrawalDays, prescriptionHash));
        emit TreatmentRecorded(herdId, msg.sender, herds[herdId].withdrawalUntil, prescriptionHash);
    }

    /// A vet records a disease test. A positive test blocks the herd; a later negative
    /// test clears it.
    function recordDiseaseTest(uint256 herdId, bool positive, bytes32 reportHash)
        external onlyRole(registry.VET_ROLE()) herdExists(herdId)
    {
        if (reportHash == bytes32(0)) revert InvalidInput();
        Herd storage h = herds[herdId];
        if (positive && !h.infected) h.infectedSince = block.timestamp;
        h.infected = positive;
        records[herdId].push(HealthRecord(RecordType.DiseaseTest, msg.sender, block.timestamp, positive, 0, reportHash));
        emit DiseaseTestRecorded(herdId, msg.sender, positive, reportHash);
    }

    function getHerd(uint256 herdId) external view herdExists(herdId) returns (Herd memory) {
        return herds[herdId];
    }

    function getHealthRecords(uint256 herdId) external view herdExists(herdId) returns (HealthRecord[] memory) {
        return records[herdId];
    }
}
