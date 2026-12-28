// Shared code for the dashboard and the consumer page.
const KIND = ["Milk lot", "Tank", "Product", "Feed lot"];
const KIND_KEY = ["MILK_LOT", "TANK", "PRODUCT", "FEED_LOT"];
const STATUS = ["Pending", "Active", "Rejected", "Consumed", "Quarantined", "Recalled"];
const ACTION = [
  "Delivered", "Test passed", "Test failed", "Pooled", "Handover started", "Handover accepted",
  "Temperature breach", "Produced", "Recalled", "Feed produced", "Feed used",
];
const UNIT = ["L", "L", "units", "kg"];
const ZERO = "0x0000000000000000000000000000000000000000";

const DC = {
  config: null,
  provider: null,
  c: {},          // read-only contracts
  names: {},      // address -> display name

  async init() {
    this.config = await (await fetch("/api/config")).json();
    this.provider = new ethers.JsonRpcProvider(location.origin + "/rpc", 31337, { staticNetwork: true, batchMaxCount: 1 });
    this.provider.pollingInterval = 500;
    for (const [key, info] of Object.entries(this.config.contracts)) {
      this.c[key] = new ethers.Contract(info.address, info.abi, this.provider);
    }
    this.names = {};
    for (const a of this.config.accounts) this.names[a.address.toLowerCase()] = a.name;
    this.HALAL = ethers.id("HALAL");
    this.ORGANIC = ethers.id("ORGANIC");
  },

  name(addr) {
    if (!addr || addr === ZERO) return "—";
    return this.names[addr.toLowerCase()] || addr.slice(0, 8) + "…";
  },

  async now() {
    return Number((await this.provider.getBlock("latest")).timestamp);
  },

  async batchCount() {
    return Number(await this.c.reg.batchCount());
  },

  async batch(id) {
    const b = await this.c.reg.getBatch(id);
    return {
      id: Number(b.id), kind: Number(b.kind), status: Number(b.status), type: b.productType,
      quantity: Number(b.quantity), remaining: Number(b.remaining), creator: b.creator,
      custodian: b.custodian, pending: b.pendingCustodian, qualityHash: b.qualityHash,
      createdAt: Number(b.createdAt), expiry: Number(b.expiry),
      parents: b.parents.map(Number), children: b.children.map(Number),
    };
  },

  async allBatches() {
    const n = await this.batchCount();
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    return Promise.all(ids.map((id) => this.batch(id)));
  },

  async history(id) {
    return (await this.c.reg.getHistory(id)).map((r) => ({
      action: Number(r.action), actor: r.actor, time: Number(r.timestamp), data: r.data,
    }));
  },

  async herds() {
    const n = Number(await this.c.s4.herdCount());
    const out = [];
    for (let i = 1; i <= n; i++) {
      const h = await this.c.s4.getHerd(i);
      out.push({ id: i, farm: h.farm, animals: Number(h.animals), species: h.species,
        withdrawalUntil: Number(h.withdrawalUntil), infected: h.infected, infectedSince: Number(h.infectedSince) });
    }
    return out;
  },

  /** Turns a contract error into a sentence. */
  explain(e) {
    const datas = [e && e.data, e && e.error && e.error.data, e && e.info && e.info.error && e.info.error.data];
    let parsed = e && e.revert ? e.revert : null;
    for (const d of datas) {
      if (parsed || typeof d !== "string" || d.length < 10) continue;
      for (const c of Object.values(this.c)) {
        try { parsed = c.interface.parseError(d); if (parsed) break; } catch (_) {}
      }
    }
    if (!parsed) return (e && (e.shortMessage || e.message)) || String(e);
    const a = [...(parsed.args || [])];
    const messages = {
      AccessControlUnauthorizedAccount: () => "this company does not have the role needed for this action",
      NotCustodian: () => `this company does not hold batch #${a[0]}`,
      NotPendingReceiver: () => `no handover of batch #${a[0]} is waiting for this company`,
      InvalidStatus: () => `batch #${a[0]} is ${STATUS[Number(a[1])]}, so this action is not allowed`,
      WrongKind: () => `batch #${a[0]} is not the right kind of batch`,
      FarmNotCertified: () => "this farm has no health certificate from the inspector",
      ReceiverNotParticipant: () => "the receiver is not a member who can hold batches",
      HandoverInProgress: () => `a handover of batch #${a[0]} is already waiting`,
      InsufficientMilk: () => `tank #${a[0]} has only ${a[2]} L left (${a[1]} L requested)`,
      BatchExpired: () => `batch #${a[0]} has expired`,
      InvalidInput: () => "invalid input (empty value, duplicate, or not allowed)",
      HerdNotOwned: () => `herd #${a[0]} does not belong to this farm`,
      HerdInfected: () => `herd #${a[0]} is blocked after a positive disease test`,
      WithdrawalPeriod: () => `herd #${a[0]} is under antibiotic withdrawal until ${fmtDate(Number(a[1]))}`,
      UnknownBatch: () => `batch #${a[0]} does not exist`,
      UnknownHerd: () => `herd #${a[0]} does not exist`,
      NotAModule: () => "only DairyChain's smart contracts can write to the registry",
    };
    const msg = messages[parsed.name] ? messages[parsed.name]() : null;
    return `${parsed.name}: ${msg || "refused"}`;
  },
};

function fmtDate(ts) {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function fmtDay(ts) {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function titleCase(s) {
  return s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");
}
function statusBadge(status) {
  return `<span class="badge st-${STATUS[status].toLowerCase()}">${STATUS[status]}</span>`;
}
function qrSvg(text, cell = 4) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createSvgTag(cell, 8);
}
