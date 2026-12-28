// Demo dashboard: act as any company of the consortium and watch the shared ledger.
const S = { me: null, wallet: null, batches: [], herds: [], now: 0, tab: "ledger", filter: "all", log: [] };
const $ = (id) => document.getElementById(id);

function account(key) { return DC.config.accounts.find((a) => a.key === key); }
function byRole(role) { return DC.config.accounts.filter((a) => a.role === role); }
function signed(key) { return DC.c[key].connect(S.wallet); }
function batchLabel(b) {
  return `#${b.id} ${b.kind === 2 || b.kind === 3 ? titleCase(b.type) : KIND[b.kind]} · ${b.quantity} ${UNIT[b.kind]}`;
}
function options(list, value, label) {
  return list.map((x) => `<option value="${esc(value(x))}">${esc(label(x))}</option>`).join("");
}

// ------------------------------------------------------------------ data + transactions
async function refresh() {
  [S.batches, S.herds, S.now] = await Promise.all([DC.allBatches(), DC.herds(), DC.now()]);
  $("clock").textContent = "Chain date: " + fmtDay(S.now);
  renderActions();
  renderTab();
}

function toast(text, ok) {
  const t = document.createElement("div");
  t.className = "toast " + (ok ? "ok" : "err");
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ok ? 2500 : 5000);
}

async function send(label, fn) {
  try {
    const tx = await fn();
    const receipt = await tx.wait();
    S.log.unshift({ ok: true, who: S.me.name, text: label, extra: `gas ${receipt.gasUsed}` });
    toast(`✔ ${label}`, true);
  } catch (e) {
    const why = DC.explain(e);
    S.log.unshift({ ok: false, who: S.me.name, text: label, extra: why });
    toast(`✘ Refused by the smart contract — ${why}`, false);
  }
  await refresh();
}

const hash = (text) => ethers.id(text + " " + Date.now());

// ------------------------------------------------------------------ action panel
function renderActions() {
  const me = S.me;
  const mine = S.batches.filter((b) => b.custodian.toLowerCase() === me.address.toLowerCase() && b.status === 1);
  const incoming = S.batches.filter((b) => b.pending.toLowerCase() === me.address.toLowerCase());
  const myHerds = S.herds.filter((h) => h.farm.toLowerCase() === me.address.toLowerCase());
  const members = DC.config.accounts.filter((a) => ["Farmer", "Collection centre", "Transporter", "Processor", "Retailer"].includes(a.role) && a.key !== me.key);

  let html = `<div class="who"><div class="avatar">${esc(me.name[0])}</div><div><h2>${esc(me.name)}</h2>
    <div class="muted">Role: ${esc(me.role)} · <span class="mono">${me.address.slice(0, 10)}…</span></div></div></div>`;

  const forms = [];

  if (me.role === "Feed supplier") {
    forms.push(`<div class="form"><h2>Register a feed lot <span class="muted">(S5 FeedSupply)</span></h2>
      <div class="row"><div><label>Feed type</label><select id="feedType"><option>Corn silage</option><option>Hay</option><option>Organic barley</option><option>Soybean meal</option></select></div>
      <div><label>Quantity (kg)</label><input id="feedKg" type="number" value="1000"></div></div>
      <div class="actions"><button class="primary" id="doFeed">Register feed lot</button></div></div>`);
  }

  if (me.role === "Farmer") {
    const feeds = mine.filter((b) => b.kind === 3);
    forms.push(`<div class="form"><h2>Deliver milk <span class="muted">(S1 MilkCollection)</span></h2>
      <div class="row"><div><label>Litres</label><input id="litres" type="number" value="250"></div>
      <div><label>Herd</label><select id="herd">${options(myHerds, (h) => h.id, (h) => `Herd #${h.id} · ${h.animals} ${h.species}`) || "<option value=0>no herd</option>"}</select></div></div>
      <label>Collection centre</label><select id="centre">${options(byRole("Collection centre"), (a) => a.address, (a) => a.name)}</select>
      <label>Feed lots eaten by this herd</label>
      <div class="checks">${feeds.map((f) => `<label><input type="checkbox" class="feedChk" value="${f.id}"> ${esc(batchLabel(f))}</label>`).join("") || '<div class="empty">No feed lot held by this farm</div>'}</div>
      <div class="actions"><button class="primary" id="doDeliver">Deliver milk</button></div></div>`);
    forms.push(`<div class="form"><h2>Register a herd <span class="muted">(S4 FarmHealth)</span></h2>
      <div class="row"><div><label>Animals</label><input id="animals" type="number" value="20"></div>
      <div><label>Species</label><input id="species" value="Holstein cows"></div></div>
      <div class="actions"><button id="doHerd">Register herd</button></div></div>`);
  }

  if (me.role === "Vet") {
    forms.push(`<div class="form"><h2>Veterinary treatment <span class="muted">(S4 FarmHealth)</span></h2>
      <label>Herd</label><select id="vHerd">${options(S.herds, (h) => h.id, (h) => `Herd #${h.id} · ${DC.name(h.farm)} · ${h.species}`)}</select>
      <div class="row"><div><label>Medicine</label><input id="drug" value="Penicillin"></div>
      <div><label>Withdrawal (days)</label><input id="wDays" type="number" value="4"></div></div>
      <div class="actions"><button class="primary" id="doTreat">Record treatment</button></div></div>`);
    forms.push(`<div class="form"><h2>Disease test <span class="muted">(S4 FarmHealth)</span></h2>
      <label>Herd</label><select id="dHerd">${options(S.herds, (h) => h.id, (h) => `Herd #${h.id} · ${DC.name(h.farm)} · ${h.species}`)}</select>
      <label>Disease</label><select id="disease"><option>Brucellosis</option><option>Tuberculosis</option><option>Mastitis</option></select>
      <div class="actions"><button class="danger" id="doPositive">Positive</button><button id="doNegative">Negative</button></div></div>`);
  }

  if (me.role === "Collection centre") {
    const tests = incoming.filter((b) => b.kind === 0 && b.status === 0);
    forms.push(`<div class="form"><h2>Milk waiting for its quality test <span class="muted">(S1)</span></h2>
      ${tests.map((b) => `<div class="list-item"><div>${esc(batchLabel(b))}<div class="muted">from ${esc(DC.name(b.creator))}</div></div>
        <div class="btns"><button class="small primary" data-test="${b.id}" data-pass="1">Pass</button><button class="small danger" data-test="${b.id}" data-pass="0">Fail</button></div></div>`).join("") || '<div class="empty">No delivery waiting</div>'}</div>`);
    const lots = mine.filter((b) => b.kind === 0);
    forms.push(`<div class="form"><h2>Pool accepted lots into a tank <span class="muted">(S1)</span></h2>
      <div class="checks">${lots.map((b) => `<label><input type="checkbox" class="poolChk" value="${b.id}"> ${esc(batchLabel(b))} · ${esc(DC.name(b.creator))}</label>`).join("") || '<div class="empty">No accepted lot</div>'}</div>
      <div class="actions"><button class="primary" id="doPool">Pool into tank</button></div></div>`);
  }

  if (me.role === "Processor") {
    const tanks = mine.filter((b) => b.kind === 1 && b.remaining > 0);
    forms.push(`<div class="form"><h2>Produce a product batch <span class="muted">(S3 ProductionRecall)</span></h2>
      <label>Tank</label><select id="tank">${options(tanks, (b) => b.id, (b) => `Tank #${b.id} · ${b.remaining} L left`) || "<option value=0>no tank held</option>"}</select>
      <div class="row"><div><label>Product</label><select id="ptype"><option>YOGURT</option><option>CHEESE</option><option>BUTTER</option><option>MILK</option></select></div>
      <div><label>Milk used (L)</label><input id="pl" type="number" value="100"></div></div>
      <div class="row"><div><label>Units made</label><input id="pu" type="number" value="500"></div>
      <div><label>Shelf life (days)</label><input id="pd" type="number" value="30"></div></div>
      <div class="actions"><button class="primary" id="doProduce">Produce</button></div></div>`);
  }

  if (me.role === "Inspector") {
    const farms = byRole("Farmer").concat([account("outsider")]);
    forms.push(`<div class="form"><h2>Recall a batch and everything made from it <span class="muted">(S3)</span></h2>
      <label>Batch</label><select id="rBatch">${options(S.batches.filter((b) => b.status !== 5), (b) => b.id, (b) => `${batchLabel(b)} · ${STATUS[b.status]}`)}</select>
      <label>Reason</label><input id="rReason" value="Contamination found in lab test">
      <div class="actions"><button class="danger" id="doRecall">Recall</button></div></div>`);
    forms.push(`<div class="form"><h2>Recall all milk of a herd <span class="muted">(disease outbreak, S3)</span></h2>
      <label>Herd</label><select id="rHerd">${options(S.herds, (h) => h.id, (h) => `Herd #${h.id} · ${DC.name(h.farm)}${h.infected ? " · INFECTED" : ""}`)}</select>
      <label>Milk delivered in the last</label><select id="rSince"><option value="7">7 days</option><option value="30">30 days</option><option value="0">since the start</option></select>
      <div class="actions"><button class="danger" id="doHerdRecall">Recall herd milk</button></div></div>`);
    forms.push(`<div class="form"><h2>Certify a farm <span class="muted">(health certificate, S1)</span></h2>
      <label>Farm</label><select id="cFarm">${options(farms, (a) => a.address, (a) => a.name)}</select>
      <div class="actions"><button id="doCertifyFarm">Certify</button></div></div>`);
  }

  if (me.role === "Certifier") {
    const holders = DC.config.accounts.filter((a) => ["Farmer", "Feed supplier", "Processor"].includes(a.role));
    forms.push(`<div class="form"><h2>Halal / organic certificates <span class="muted">(S6 Certification)</span></h2>
      <label>Company</label><select id="hHolder">${options(holders, (a) => a.address, (a) => a.name)}</select>
      <div class="row"><div><label>Certificate</label><select id="hType"><option>HALAL</option><option>ORGANIC</option></select></div>
      <div><label>Valid (days)</label><input id="hDays" type="number" value="365"></div></div>
      <div class="actions"><button class="primary" id="doIssue">Issue</button><button class="danger" id="doRevoke">Revoke</button></div></div>`);
  }

  if (me.role === "Admin") {
    const roles = ["FARMER_ROLE", "CENTRE_ROLE", "TRANSPORTER_ROLE", "PROCESSOR_ROLE", "RETAILER_ROLE", "INSPECTOR_ROLE", "FEED_SUPPLIER_ROLE", "VET_ROLE", "CERTIFIER_ROLE"];
    forms.push(`<div class="form"><h2>Admit a member <span class="muted">(Registry)</span></h2>
      <p class="muted">The admin admits companies by giving them a role. It cannot act on batches, and it cannot give itself a role.</p>
      <label>Account</label><select id="gAcc">${options(DC.config.accounts, (a) => a.address, (a) => a.name)}</select>
      <label>Role</label><select id="gRole">${options(roles, (r) => r, (r) => r.replace("_ROLE", "").replace("_", " "))}</select>
      <div class="actions"><button class="primary" id="doGrant">Grant role</button></div></div>`);
  }

  if (me.role === "None") {
    forms.push(`<div class="form"><h2>Try to cheat</h2><p class="muted">This account has no role. Every action should be refused.</p>
      <div class="actions"><button class="danger" id="doFakeMilk">Inject a fake milk delivery</button><button class="danger" id="doFakeRecall">Trigger a fake recall</button></div></div>`);
  }

  // incoming handovers (two-signature) and held batches: every company that can hold batches
  if (["Farmer", "Collection centre", "Transporter", "Processor", "Retailer"].includes(me.role)) {
    const acc = incoming.filter((b) => !(b.kind === 0 && b.status === 0));
    forms.push(`<div class="form"><h2>Incoming handovers <span class="muted">(S2 ColdChain)</span></h2>
      ${acc.map((b) => `<div class="list-item"><div>${esc(batchLabel(b))}<div class="muted">from ${esc(DC.name(b.custodian))}</div></div>
        <div class="btns"><button class="small primary" data-accept="${b.id}">Accept</button></div></div>`).join("") || '<div class="empty">Nothing waiting</div>'}</div>`);
  }
  if (["Feed supplier", "Farmer", "Collection centre", "Transporter", "Processor", "Retailer"].includes(me.role)) {
    const held = mine.filter((b) => !(me.role === "Farmer" && b.kind === 0));
    forms.push(`<div class="form"><h2>Batches I hold <span class="muted">(S2 ColdChain)</span></h2>
      ${held.map((b) => `<div class="list-item"><div><a href="#" data-open="${b.id}">${esc(batchLabel(b))}</a>${b.pending !== ZERO ? `<div class="muted">waiting for ${esc(DC.name(b.pending))}</div>` : ""}</div>
        <div class="btns">${b.pending === ZERO ? `<select class="small" data-to="${b.id}" style="width:130px">${options(members, (a) => a.address, (a) => a.name)}</select>
        <button class="small" data-give="${b.id}">Hand over</button>` : ""}<button class="small danger" data-breach="${b.id}" title="Report a temperature breach">🌡</button></div></div>`).join("") || '<div class="empty">No active batch</div>'}</div>`);
  }
  if (["Retailer", "Transporter"].includes(me.role)) {
    forms.push(`<p class="muted" style="margin-top:12px">Click a batch in the ledger to see its full history and its QR code.</p>`);
  }

  $("actions").innerHTML = html + forms.join("");
  wireActions();
}

function wireActions() {
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  const checked = (cls) => [...document.querySelectorAll("." + cls + ":checked")].map((x) => Number(x.value));
  const days = (n) => S.now + Number(n) * 86400;

  on("doFeed", () => send(`Register ${$("feedKg").value} kg of ${$("feedType").value}`,
    () => signed("s5").produceFeedLot(Number($("feedKg").value), $("feedType").value, hash("feed analysis"))));
  on("doDeliver", () => send(`Deliver ${$("litres").value} L of milk (herd #${$("herd").value})`,
    () => signed("s1").deliverMilkLot(Number($("litres").value), $("centre").value, Number($("herd").value), checked("feedChk"))));
  on("doHerd", () => send(`Register a herd of ${$("animals").value} ${$("species").value}`,
    () => signed("s4").registerHerd(Number($("animals").value), $("species").value)));
  on("doTreat", () => send(`Treat herd #${$("vHerd").value} with ${$("drug").value} (${$("wDays").value} days withdrawal)`,
    () => signed("s4").recordTreatment(Number($("vHerd").value), Number($("wDays").value), hash($("drug").value))));
  on("doPositive", () => send(`${$("disease").value} test POSITIVE for herd #${$("dHerd").value}`,
    () => signed("s4").recordDiseaseTest(Number($("dHerd").value), true, hash($("disease").value))));
  on("doNegative", () => send(`${$("disease").value} test negative for herd #${$("dHerd").value}`,
    () => signed("s4").recordDiseaseTest(Number($("dHerd").value), false, hash($("disease").value))));
  on("doPool", () => send(`Pool lots ${checked("poolChk").map((i) => "#" + i).join(", ")} into a tank`,
    () => signed("s1").poolIntoTank(checked("poolChk"))));
  on("doProduce", () => send(`Produce ${$("pu").value} ${$("ptype").value} from tank #${$("tank").value}`,
    () => signed("s3").produceProductBatch(Number($("tank").value), $("ptype").value, Number($("pl").value), Number($("pu").value), days($("pd").value))));
  on("doRecall", () => send(`Recall batch #${$("rBatch").value} (${$("rReason").value})`,
    () => signed("s3").triggerRecall(Number($("rBatch").value), hash($("rReason").value))));
  on("doHerdRecall", () => {
    const d = Number($("rSince").value);
    return send(`Recall all milk of herd #${$("rHerd").value}`, () => signed("s3").recallHerdLots(Number($("rHerd").value), d ? S.now - d * 86400 : 0, hash("disease outbreak")));
  });
  on("doCertifyFarm", () => send(`Certify ${DC.name($("cFarm").value)}`, () => signed("s1").certifyFarm($("cFarm").value, hash("vet certificate"))));
  on("doIssue", () => send(`Issue ${$("hType").value} certificate to ${DC.name($("hHolder").value)}`,
    () => signed("s6").issueCertificate($("hHolder").value, ethers.id($("hType").value), hash("certificate"), days($("hDays").value))));
  on("doRevoke", () => send(`Revoke ${$("hType").value} certificate of ${DC.name($("hHolder").value)}`,
    () => signed("s6").revokeCertificate($("hHolder").value, ethers.id($("hType").value))));
  on("doGrant", async () => {
    const role = await DC.c.reg[$("gRole").value]();
    return send(`Give ${$("gRole").value} to ${DC.name($("gAcc").value)}`, () => signed("reg").grantRole(role, $("gAcc").value));
  });
  on("doFakeMilk", () => send("Inject a fake 1000 L milk delivery", () => signed("s1").deliverMilkLot(1000, account("centre").address, 1, [])));
  on("doFakeRecall", () => send("Trigger a fake recall of batch #1", () => signed("s3").triggerRecall(1, hash("fake"))));

  document.querySelectorAll("[data-test]").forEach((b) => (b.onclick = () => {
    const pass = b.dataset.pass === "1";
    send(`Quality test of lot #${b.dataset.test}: ${pass ? "passed" : "failed"}`, () => signed("s1").recordQualityTest(Number(b.dataset.test), pass, hash("lab report")));
  }));
  document.querySelectorAll("[data-accept]").forEach((b) => (b.onclick = () =>
    send(`Accept batch #${b.dataset.accept}`, () => signed("s2").acceptHandover(Number(b.dataset.accept)))));
  document.querySelectorAll("[data-give]").forEach((b) => (b.onclick = () => {
    const to = document.querySelector(`[data-to="${b.dataset.give}"]`).value;
    send(`Hand over batch #${b.dataset.give} to ${DC.name(to)}`, () => signed("s2").initiateHandover(Number(b.dataset.give), to));
  }));
  document.querySelectorAll("[data-breach]").forEach((b) => (b.onclick = () =>
    send(`Report a temperature breach on batch #${b.dataset.breach} (9.5 °C)`, () => signed("s2").reportTemperatureBreach(Number(b.dataset.breach), 95, hash("probe 9.5C")))));
  document.querySelectorAll("[data-open]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); openBatch(Number(a.dataset.open)); }));
}

// ------------------------------------------------------------------ right panel tabs
function renderTab() {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === S.tab));
  ({ ledger: renderLedger, herds: renderHerds, contracts: renderContracts, activity: renderActivity })[S.tab]();
}

function renderLedger() {
  const kinds = [["all", "All"], ["3", "Feed lots"], ["0", "Milk lots"], ["1", "Tanks"], ["2", "Products"]];
  const rows = S.batches.filter((b) => S.filter === "all" || String(b.kind) === S.filter).slice().reverse();
  $("tab").innerHTML = `<div class="filters">${kinds.map(([k, l]) => `<button class="chip ${S.filter === k ? "on" : ""}" data-filter="${k}">${l}</button>`).join("")}</div>
    <table><thead><tr><th>#</th><th>Batch</th><th>Quantity</th><th>Status</th><th>Held by</th><th>Created by</th></tr></thead><tbody>
    ${rows.map((b) => `<tr data-row="${b.id}"><td>${b.id}</td><td><b>${esc(b.kind === 2 || b.kind === 3 ? titleCase(b.type) : KIND[b.kind])}</b> <span class="kind">${KIND[b.kind]}</span></td>
      <td>${b.quantity} ${UNIT[b.kind]}${b.kind === 1 ? ` <span class="muted">(${b.remaining} left)</span>` : ""}</td><td>${statusBadge(b.status)}</td>
      <td>${esc(DC.name(b.custodian))}${b.pending !== ZERO ? ` <span class="muted">→ ${esc(DC.name(b.pending))}</span>` : ""}</td><td>${esc(DC.name(b.creator))}</td></tr>`).join("")}
    </tbody></table>`;
  document.querySelectorAll("[data-filter]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.filter; renderLedger(); }));
  document.querySelectorAll("[data-row]").forEach((r) => (r.onclick = () => openBatch(Number(r.dataset.row))));
}

function herdState(h) {
  if (h.infected) return `<span class="badge st-recalled">Infected since ${fmtDay(h.infectedSince)}</span>`;
  if (h.withdrawalUntil > S.now) return `<span class="badge st-quarantined">Withdrawal until ${fmtDay(h.withdrawalUntil)}</span>`;
  return `<span class="badge st-active">Can deliver</span>`;
}

function renderHerds() {
  $("tab").innerHTML = `<table><thead><tr><th>Herd</th><th>Farm</th><th>Animals</th><th>Status</th></tr></thead><tbody>
    ${S.herds.map((h) => `<tr data-herd="${h.id}"><td>#${h.id}</td><td>${esc(DC.name(h.farm))}</td><td>${h.animals} ${esc(h.species)}</td><td>${herdState(h)}</td></tr>`).join("")}
    </tbody></table><div id="herdDetail"></div>`;
  document.querySelectorAll("[data-herd]").forEach((r) => (r.onclick = async () => {
    const id = Number(r.dataset.herd);
    const recs = await DC.c.s4.getHealthRecords(id);
    const lots = (await DC.c.s1.getLotsOfHerd(id)).map(Number);
    $("herdDetail").innerHTML = `<h3>Herd #${id} – health history</h3>
      <ul class="timeline">${recs.map((x) => `<li class="${x.positive ? "bad" : ""}"><b>${Number(x.recordType) === 0 ? `Treatment, ${x.withdrawalDays} days withdrawal` : `Disease test: ${x.positive ? "POSITIVE" : "negative"}`}</b>
        <div class="t">${fmtDate(Number(x.timestamp))} · ${esc(DC.name(x.vet))}</div></li>`).join("") || '<li>No record</li>'}</ul>
      <h3>Milk lots delivered by this herd</h3><div class="links">${lots.map((l) => `<button data-open="${l}">#${l}</button>`).join("") || '<span class="empty">None</span>'}</div>`;
    document.querySelectorAll("#herdDetail [data-open]").forEach((a) => (a.onclick = () => openBatch(Number(a.dataset.open))));
  }));
}

function renderContracts() {
  const desc = {
    reg: "Shared ledger: batches, roles, history and lineage. Written only by S1, S2, S3 and S5.",
    s1: "Farm certificates, milk deliveries (herd + feed), quality tests, pooling into tanks.",
    s2: "Two-signature handovers of every batch, temperature breaches.",
    s3: "Production of yogurt, cheese, butter; recall of a batch, recall of a herd's milk.",
    s4: "Herd registry, vet treatments with withdrawal periods, disease tests.",
    s5: "Feed lots registered by the feed supplier, with the hash of their lab analysis.",
    s6: "Halal and organic certificates; checks the whole chain of a product.",
  };
  $("tab").innerHTML = `<table><thead><tr><th>Contract</th><th>Address</th><th>Purpose</th></tr></thead><tbody>
    ${Object.entries(DC.config.contracts).map(([k, c]) => `<tr><td><b>${k === "reg" ? "" : k.toUpperCase() + " "}${c.name}</b></td><td class="mono">${c.address.slice(0, 12)}…</td><td>${desc[k]}</td></tr>`).join("")}
    </tbody></table>`;
}

function renderActivity() {
  $("tab").innerHTML = `<div class="log">${S.log.map((l) => `<div class="entry"><span class="${l.ok ? "ok" : "err"}">${l.ok ? "✔" : "✘"}</span>
    <div><b>${esc(l.who)}</b>: ${esc(l.text)}<div class="muted">${esc(l.extra)}</div></div></div>`).join("") || '<div class="empty">No transaction yet in this session</div>'}</div>`;
}

// ------------------------------------------------------------------ batch detail
async function openBatch(id) {
  const b = await DC.batch(id);
  const [hist, back, labelsH, labelsO] = await Promise.all([
    DC.history(id), DC.c.reg.traceBack(id), DC.c.s6.checkBatch(id, DC.HALAL), DC.c.s6.checkBatch(id, DC.ORGANIC),
  ]);
  let herd = "";
  if (b.kind === 0) {
    const hid = Number(await DC.c.s1.herdOfLot(id));
    if (hid) { const h = S.herds.find((x) => x.id === hid); herd = `<div class="k">Herd</div><div>#${hid} · ${h ? `${h.animals} ${esc(h.species)}` : ""}</div>`; }
  }
  const origin = back.map(Number).filter((x) => x !== id);
  const url = `${DC.config.publicUrl}/verify.html?batch=${id}`;
  const label = (ok, name) => `<span class="badge ${ok[0] ? "label-yes" : "label-no"}">${ok[0] ? "✔" : "✘"} ${name}</span>`;
  $("drawer").innerHTML = `<button class="close" id="closeDrawer">✕</button>
    <h2 style="font-size:18px">#${b.id} ${esc(b.kind === 2 || b.kind === 3 ? titleCase(b.type) : KIND[b.kind])} ${statusBadge(b.status)}</h2>
    <div class="muted" style="margin-bottom:12px">${KIND[b.kind]} · ${b.quantity} ${UNIT[b.kind]}</div>
    <div class="facts">
      <div class="k">Created by</div><div>${esc(DC.name(b.creator))}</div>
      <div class="k">Held by</div><div>${esc(DC.name(b.custodian))}${b.pending !== ZERO ? ` (handover to ${esc(DC.name(b.pending))} waiting)` : ""}</div>
      <div class="k">Created</div><div>${fmtDate(b.createdAt)}</div>
      ${b.expiry ? `<div class="k">Expires</div><div>${fmtDay(b.expiry)}</div>` : ""}
      ${b.kind === 1 ? `<div class="k">Milk left</div><div>${b.remaining} L</div>` : ""}
      ${herd}
      ${b.qualityHash !== ethers.ZeroHash ? `<div class="k">Lab report hash</div><div class="mono">${b.qualityHash.slice(0, 18)}…</div>` : ""}
    </div>
    <h3>Labels (whole chain checked by S6)</h3><div class="labels">${label(labelsH, "Halal")} ${label(labelsO, "Organic")}</div>
    <h3>Made from</h3><div class="links">${b.parents.map((p) => `<button data-open="${p}">#${p}</button>`).join("") || '<span class="empty">Nothing (origin)</span>'}</div>
    <h3>Used in</h3><div class="links">${b.children.map((p) => `<button data-open="${p}">#${p}</button>`).join("") || '<span class="empty">Nothing yet</span>'}</div>
    <h3>Full origin</h3><div class="links">${origin.map((p) => { const x = S.batches.find((y) => y.id === p); return `<button data-open="${p}">${x ? esc(batchLabel(x)) : "#" + p}</button>`; }).join("") || '<span class="empty">—</span>'}</div>
    <h3>Signed history</h3><ul class="timeline">${hist.map((h) => `<li class="${[2, 6, 8].includes(h.action) ? "bad" : ""}"><b>${ACTION[h.action]}</b> · ${esc(DC.name(h.actor))}<div class="t">${fmtDate(h.time)}</div></li>`).join("")}</ul>
    ${b.kind === 2 ? `<h3>Consumer QR code</h3><div class="qr">${qrSvg(url, 3)}<div><div class="muted">Scan with a phone on the same Wi-Fi, or</div><a href="verify.html?batch=${id}" target="_blank">open the consumer page</a></div></div>` : ""}`;
  $("drawer").classList.add("open");
  $("closeDrawer").onclick = () => $("drawer").classList.remove("open");
  document.querySelectorAll("#drawer [data-open]").forEach((a) => (a.onclick = () => openBatch(Number(a.dataset.open))));
}

// ------------------------------------------------------------------ start
async function skip(days) {
  await DC.provider.send("evm_increaseTime", [days * 86400]);
  await DC.provider.send("evm_mine", []);
  S.log.unshift({ ok: true, who: "Demo", text: `Time moved forward ${days} day(s)`, extra: "" });
  await refresh();
}

async function start() {
  await DC.init();
  const sel = $("actAs");
  sel.innerHTML = DC.config.accounts.map((a) => `<option value="${a.key}">${esc(a.name)} — ${esc(a.role)}</option>`).join("");
  const select = (key) => {
    S.me = account(key);
    S.wallet = new ethers.Wallet(S.me.privateKey, DC.provider);
    sel.value = key;
    renderActions();
  };
  sel.onchange = () => select(sel.value);
  select("farmerA");
  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; renderTab(); }));
  $("plus1").onclick = () => skip(1);
  $("plus5").onclick = () => skip(5);
  $("reset").onclick = async () => {
    if (!confirm("Reset the demo to the starting scenario?")) return;
    await fetch("/api/reset", { method: "POST" });
    await DC.init();
    S.log = [];
    select(S.me.key);
    await refresh();
  };
  await refresh();
}

start().catch((e) => { $("actions").textContent = "Could not connect: " + e.message; });
