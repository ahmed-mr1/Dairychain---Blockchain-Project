// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title DairyRegistry - the shared ledger of DairyChain
 * @notice Holds the ASSETS (batches), the participants' ROLES, the per-batch HISTORY and
 *         the LINEAGE links. It contains no business rules of its own: it can only be
 *         changed by the three business smart contracts (S1, S2, S3), registered once at
 *         deployment and then locked forever.
 *
 *   S1 MilkCollection   -> farm certification, milk deliveries, quality tests, pooling
 *   S2 ColdChain        -> custody handovers, temperature breaches
 *   S3 ProductionRecall -> production of product batches, recalls
 *
 *  Anyone can READ (getBatch, getHistory, traceBack, traceForward).
 */
contract DairyRegistry is AccessControl {
    // ------------------------------------------------------------------ Roles
    bytes32 public constant FARMER_ROLE      = keccak256("FARMER_ROLE");
    bytes32 public constant CENTRE_ROLE      = keccak256("CENTRE_ROLE");      // collection centre
    bytes32 public constant TRANSPORTER_ROLE = keccak256("TRANSPORTER_ROLE");
    bytes32 public constant PROCESSOR_ROLE   = keccak256("PROCESSOR_ROLE");
    bytes32 public constant RETAILER_ROLE    = keccak256("RETAILER_ROLE");
    bytes32 public constant INSPECTOR_ROLE   = keccak256("INSPECTOR_ROLE");   // food-safety authority

    // ------------------------------------------------------------------ Types
    enum Kind   { MILK_LOT, TANK, PRODUCT }
    enum Status { Pending, Active, Rejected, Consumed, Quarantined, Recalled }
    enum Action {
        Delivered, TestPassed, TestFailed, Pooled, HandoverInitiated,
        HandoverAccepted, TemperatureBreach, Produced, Recalled
    }

    struct Batch {
        uint256 id;
        Kind kind;
        Status status;
        string productType;       // "RAW_MILK", "YOGURT", "CHEESE", "BUTTER"...
        uint256 quantity;         // litres for milk/tanks, units for products
        uint256 remaining;        // litres still available (tanks only)
        address creator;
        address custodian;        // who physically holds it now
        address pendingCustodian; // receiver of an in-progress handover (0 if none)
        bytes32 qualityHash;      // hash of the lab report (document stays off-chain)
        uint256 createdAt;
        uint256 expiry;           // products only (0 = none)
        uint256[] parents;
        uint256[] children;
    }

    struct Record {
        Action action;
        address actor;
        uint256 timestamp;
        bytes32 data;             // hash of supporting evidence, or a small encoded value
    }

    // ------------------------------------------------------------------ Storage (world state)
    uint256 public batchCount;
    mapping(uint256 => Batch) private batches;
    mapping(uint256 => Record[]) private histories;
    mapping(address => bytes32) public farmCertificate;

    address public milkCollection;    // S1
    address public coldChain;         // S2
    address public productionRecall;  // S3
    bool public modulesLocked;

    // ------------------------------------------------------------------ Events
    event ModulesRegistered(address milkCollection, address coldChain, address productionRecall);
    event BatchCreated(uint256 indexed id, Kind kind, string productType, uint256 quantity, address indexed creator);
    event StatusChanged(uint256 indexed id, Status status);
    event CustodyChanged(uint256 indexed id, address indexed from, address indexed to);
    event FarmCertified(address indexed farmer, bytes32 certHash);

    // ------------------------------------------------------------------ Errors
    error NotAModule(address caller);
    error ModulesAlreadyLocked();
    error UnknownBatch(uint256 id);
    error InvalidInput();

    /// @param admin consortium governance account (in production: controlled jointly by the
    ///        member companies, so no single company is in charge).
    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    /// Registers the three business smart contracts ONCE. After this, nobody (not even the
    /// admin) can add another writer, so the admin cannot bypass the business rules.
    function registerModules(address s1, address s2, address s3) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (modulesLocked) revert ModulesAlreadyLocked();
        if (s1 == address(0) || s2 == address(0) || s3 == address(0)) revert InvalidInput();
        milkCollection = s1;
        coldChain = s2;
        productionRecall = s3;
        modulesLocked = true;
        emit ModulesRegistered(s1, s2, s3);
    }

    modifier onlyModule() {
        if (msg.sender != milkCollection && msg.sender != coldChain && msg.sender != productionRecall) {
            revert NotAModule(msg.sender);
        }
        _;
    }

    modifier exists(uint256 id) {
        if (id == 0 || id > batchCount) revert UnknownBatch(id);
        _;
    }

    // ================================================================== Writes (S1, S2, S3 only)
    function setFarmCertificate(address farmer, bytes32 certHash) external onlyModule {
        farmCertificate[farmer] = certHash;
        emit FarmCertified(farmer, certHash);
    }

    function createBatch(Kind kind, string calldata productType, uint256 quantity, uint256 expiry, address creator)
        external onlyModule returns (uint256 id)
    {
        id = ++batchCount;
        Batch storage b = batches[id];
        b.id = id;
        b.kind = kind;
        b.status = Status.Active;
        b.productType = productType;
        b.quantity = quantity;
        b.creator = creator;
        b.custodian = creator;
        b.createdAt = block.timestamp;
        b.expiry = expiry;
        emit BatchCreated(id, kind, productType, quantity, creator);
    }

    function setStatus(uint256 id, Status s) external onlyModule exists(id) {
        batches[id].status = s;
        emit StatusChanged(id, s);
    }

    function setCustodian(uint256 id, address to) external onlyModule exists(id) {
        address from = batches[id].custodian;
        batches[id].custodian = to;
        batches[id].pendingCustodian = address(0);
        emit CustodyChanged(id, from, to);
    }

    function setPendingCustodian(uint256 id, address to) external onlyModule exists(id) {
        batches[id].pendingCustodian = to;
    }

    function setQualityHash(uint256 id, bytes32 h) external onlyModule exists(id) {
        batches[id].qualityHash = h;
    }

    function setRemaining(uint256 id, uint256 litres) external onlyModule exists(id) {
        batches[id].remaining = litres;
    }

    function link(uint256 parentId, uint256 childId) external onlyModule exists(parentId) exists(childId) {
        batches[childId].parents.push(parentId);
        batches[parentId].children.push(childId);
    }

    function log(uint256 id, Action a, address actor, bytes32 data) external onlyModule exists(id) {
        histories[id].push(Record(a, actor, block.timestamp, data));
    }

    // ================================================================== Reads (anyone)
    function getBatch(uint256 id) external view exists(id) returns (Batch memory) {
        return batches[id];
    }

    function getHistory(uint256 id) external view exists(id) returns (Record[] memory) {
        return histories[id];
    }

    /// Root batch + all descendants (farm lot -> tanks -> products). Used for recalls.
    function traceForward(uint256 rootId) public view exists(rootId) returns (uint256[] memory) {
        return _walk(rootId, true);
    }

    /// Root batch + all ancestors (product -> tank -> farm lots). Used for provenance.
    function traceBack(uint256 rootId) public view exists(rootId) returns (uint256[] memory) {
        return _walk(rootId, false);
    }

    /// Depth-first graph walk over children (forward) or parents (back).
    function _walk(uint256 rootId, bool forward) internal view returns (uint256[] memory out) {
        uint256 n = batchCount;
        bool[] memory seen = new bool[](n + 1);
        uint256[] memory stack = new uint256[](n);
        uint256[] memory result = new uint256[](n);
        uint256 sp; uint256 count;

        stack[sp++] = rootId;
        seen[rootId] = true;
        while (sp > 0) {
            uint256 cur = stack[--sp];
            result[count++] = cur;
            uint256[] storage next = forward ? batches[cur].children : batches[cur].parents;
            for (uint256 i = 0; i < next.length; i++) {
                uint256 nx = next[i];
                if (!seen[nx]) { seen[nx] = true; stack[sp++] = nx; }
            }
        }
        out = new uint256[](count);
        for (uint256 i = 0; i < count; i++) out[i] = result[i];
    }
}
