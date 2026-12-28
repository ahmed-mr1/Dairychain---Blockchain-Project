// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title DairyRegistry - shared ledger of DairyChain
 * @notice Stores the batches (feed lots, milk lots, tanks, products), the roles of the
 *         participants, the history of each batch and the links between batches.
 *         Only the business contracts registered at deployment can write to it.
 *         Anyone can read it.
 */
contract DairyRegistry is AccessControl {
    // Roles
    bytes32 public constant FARMER_ROLE        = keccak256("FARMER_ROLE");
    bytes32 public constant CENTRE_ROLE        = keccak256("CENTRE_ROLE");
    bytes32 public constant TRANSPORTER_ROLE   = keccak256("TRANSPORTER_ROLE");
    bytes32 public constant PROCESSOR_ROLE     = keccak256("PROCESSOR_ROLE");
    bytes32 public constant RETAILER_ROLE      = keccak256("RETAILER_ROLE");
    bytes32 public constant INSPECTOR_ROLE     = keccak256("INSPECTOR_ROLE");
    bytes32 public constant FEED_SUPPLIER_ROLE = keccak256("FEED_SUPPLIER_ROLE");
    bytes32 public constant VET_ROLE           = keccak256("VET_ROLE");
    bytes32 public constant CERTIFIER_ROLE     = keccak256("CERTIFIER_ROLE");

    enum Kind   { MILK_LOT, TANK, PRODUCT, FEED_LOT }
    enum Status { Pending, Active, Rejected, Consumed, Quarantined, Recalled }
    enum Action {
        Delivered, TestPassed, TestFailed, Pooled, HandoverInitiated,
        HandoverAccepted, TemperatureBreach, Produced, Recalled, FeedProduced, FeedUsed
    }

    struct Batch {
        uint256 id;
        Kind kind;
        Status status;
        string productType;       // RAW_MILK, YOGURT, CHEESE, BUTTER, or the feed type
        uint256 quantity;         // litres (milk, tanks), units (products), kg (feed)
        uint256 remaining;        // litres left in a tank
        address creator;
        address custodian;        // who holds it now
        address pendingCustodian; // receiver of a handover in progress
        bytes32 qualityHash;      // hash of the lab report
        uint256 createdAt;
        uint256 expiry;           // products only
        uint256[] parents;
        uint256[] children;
    }

    struct Record {
        Action action;
        address actor;
        uint256 timestamp;
        bytes32 data;
    }

    uint256 public batchCount;
    mapping(uint256 => Batch) private batches;
    mapping(uint256 => Record[]) private histories;
    mapping(address => bytes32) public farmCertificate;

    mapping(address => bool) public isModule;
    bool public modulesLocked;

    event ModulesRegistered(address[] modules);
    event BatchCreated(uint256 indexed id, Kind kind, string productType, uint256 quantity, address indexed creator);
    event StatusChanged(uint256 indexed id, Status status);
    event CustodyChanged(uint256 indexed id, address indexed from, address indexed to);
    event FarmCertified(address indexed farmer, bytes32 certHash);

    error NotAModule(address caller);
    error ModulesAlreadyLocked();
    error UnknownBatch(uint256 id);
    error InvalidInput();

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    /// Registers the business contracts once. After that, no other account can write.
    function registerModules(address[] calldata modules) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (modulesLocked) revert ModulesAlreadyLocked();
        for (uint256 i = 0; i < modules.length; i++) {
            if (modules[i] == address(0)) revert InvalidInput();
            isModule[modules[i]] = true;
        }
        modulesLocked = true;
        emit ModulesRegistered(modules);
    }

    /// Audit fix T2: the admin cannot give itself an operational role.
    function grantRole(bytes32 role, address account) public override {
        if (role != DEFAULT_ADMIN_ROLE && hasRole(DEFAULT_ADMIN_ROLE, account)) revert InvalidInput();
        super.grantRole(role, account);
    }

    modifier onlyModule() {
        if (!isModule[msg.sender]) revert NotAModule(msg.sender);
        _;
    }

    modifier exists(uint256 id) {
        if (id == 0 || id > batchCount) revert UnknownBatch(id);
        _;
    }

    // ---------------------------------------------------------------- writes (modules only)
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

    // ---------------------------------------------------------------- reads (anyone)
    function getBatch(uint256 id) external view exists(id) returns (Batch memory) {
        return batches[id];
    }

    function getHistory(uint256 id) external view exists(id) returns (Record[] memory) {
        return histories[id];
    }

    /// The batch and everything made from it.
    function traceForward(uint256 rootId) public view exists(rootId) returns (uint256[] memory) {
        return _walk(rootId, true);
    }

    /// The batch and everything it was made from.
    function traceBack(uint256 rootId) public view exists(rootId) returns (uint256[] memory) {
        return _walk(rootId, false);
    }

    function _walk(uint256 rootId, bool forward) internal view returns (uint256[] memory out) {
        uint256 n = batchCount;
        bool[] memory seen = new bool[](n + 1);
        uint256[] memory stack = new uint256[](n);
        uint256[] memory result = new uint256[](n);
        uint256 sp;
        uint256 count;

        stack[sp++] = rootId;
        seen[rootId] = true;
        while (sp > 0) {
            uint256 cur = stack[--sp];
            result[count++] = cur;
            uint256[] storage next = forward ? batches[cur].children : batches[cur].parents;
            for (uint256 i = 0; i < next.length; i++) {
                uint256 nx = next[i];
                if (!seen[nx]) {
                    seen[nx] = true;
                    stack[sp++] = nx;
                }
            }
        }
        out = new uint256[](count);
        for (uint256 i = 0; i < count; i++) out[i] = result[i];
    }
}
