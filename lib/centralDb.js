// BASELINE for the evaluation: the same dairy tracking implemented as a classic
// centralized database, run by ONE operator (e.g. the processor or a software vendor).
//
// The application layer enforces the same business rules as the smart contract.
// The difference is the trust model: the database administrator (or anyone with
// DB credentials) can run direct UPDATE / DELETE statements that bypass the app.
// Even with an audit-log table, the same admin can edit that table too.
//
// This class simulates exactly that, so the KPI script can run the same insider
// attacks against both systems.

class CentralDb {
  constructor() {
    this.batches = new Map();   // id -> row
    this.auditLog = [];         // "audit trail" table, also editable by the admin
    this.nextId = 1;
  }

  // ---------------- application API (rules enforced, like the contract) -----
  insertBatch(row) {
    const id = this.nextId++;
    this.batches.set(id, { id, ...row });
    this.auditLog.push({ id, action: "INSERT", row: { ...row } });
    return id;
  }

  recordQualityTest(id, passed, reportHash) {
    const b = this.batches.get(id);
    if (b.status !== "Pending") throw new Error("InvalidStatus");
    b.status = passed ? "Active" : "Rejected";
    b.qualityHash = reportHash;
    this.auditLog.push({ id, action: "TEST", passed });
  }

  // ---------------- direct DB access (what an admin / insider can do) -------
  adminUpdate(id, fields) {
    Object.assign(this.batches.get(id), fields);         // UPDATE batches SET ...
  }

  adminDeleteAuditEntries(predicate) {
    this.auditLog = this.auditLog.filter((e) => !predicate(e)); // DELETE FROM audit_log ...
  }

  /** "Detection" available to other companies: they can only read what the operator shows them. */
  looksConsistent() {
    return true; // nothing outside the operator's database to compare against
  }
}

module.exports = { CentralDb };
