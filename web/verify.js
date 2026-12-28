// Consumer page: what a shopper sees after scanning the QR code on a product.
const page = document.getElementById("page");
const BRAND = `<div class="brand">● DairyChain <span class="muted" style="font-weight:400">verified product</span></div>`;

function askForBatch() {
  page.innerHTML = `${BRAND}<div class="card"><h2>Check a product</h2>
    <label>Batch number printed on the package</label>
    <div class="row"><input id="num" type="number" min="1" value="9"><button class="primary" id="go" style="flex:0">Check</button></div></div>`;
  document.getElementById("go").onclick = () => (location.search = "?batch=" + document.getElementById("num").value);
}

async function load(id) {
  await DC.init();
  const n = await DC.batchCount();
  if (!(id >= 1 && id <= n)) return askForBatch();

  const now = await DC.now();
  const product = await DC.batch(id);
  const ids = (await DC.c.reg.traceBack(id)).map(Number);
  const chain = await Promise.all(ids.map((x) => DC.batch(x)));
  const histories = await Promise.all(ids.map((x) => DC.history(x)));
  const [halal, organic] = await Promise.all([DC.c.s6.checkBatch(id, DC.HALAL), DC.c.s6.checkBatch(id, DC.ORGANIC)]);

  // verdict
  let verdict;
  const recall = histories[0].find((h) => h.action === 8);
  if (product.status === 5) verdict = ["bad", "Do not consume", `This batch was recalled${recall ? " on " + fmtDay(recall.time) + " by the " + DC.name(recall.actor).toLowerCase() : ""}. Return it to the shop.`];
  else if (product.status === 4) verdict = ["bad", "Do not consume", "A cold-chain problem was reported for this batch."];
  else if (product.expiry && now > product.expiry) verdict = ["warn", "Expired", `Best before ${fmtDay(product.expiry)}.`];
  else if (product.kind !== 2) verdict = ["warn", "Not a consumer product", `This is a ${KIND[product.kind].toLowerCase()}, not a packaged product.`];
  else verdict = ["safe", "✔ Safe to consume", `Best before ${fmtDay(product.expiry)}. No recall, no cold-chain problem.`];

  // origin
  const lots = chain.filter((b) => b.kind === 0);
  const feeds = chain.filter((b) => b.kind === 3);
  const farms = await Promise.all(lots.map(async (l) => {
    const herdId = Number(await DC.c.s1.herdOfLot(l.id));
    const h = herdId ? await DC.c.s4.getHerd(herdId) : null;
    const tested = histories[ids.indexOf(l.id)].find((x) => x.action === 1);
    return `<div class="o"><b>${esc(DC.name(l.creator))}</b> · ${l.quantity} L of milk
      <div class="muted">${h ? `${Number(h.animals)} ${esc(h.species)}` : ""}${tested ? ` · quality test passed ${fmtDay(tested.time)}` : ""}</div></div>`;
  }));
  const feedHtml = feeds.map((f) => `<div class="o"><b>${esc(f.type)}</b> · from ${esc(DC.name(f.creator))}<div class="muted">lab analysis on record · ${statusBadge(f.status)}</div></div>`);

  // journey: every signed step in the product's chain, in time order
  const say = (h, b) => {
    const who = DC.name(h.actor);
    switch (h.action) {
      case 9: return `${b.type} produced by ${who}`;
      case 0: return `Milk delivered by ${who}`;
      case 1: return `Milk quality test passed (${who})`;
      case 3: return b.kind === 1 ? `Milk pooled into tank #${b.id} (${who})` : null;
      case 5: return `Received by ${who}`;
      case 6: return `⚠ Temperature problem reported by ${who}`;
      case 7: return b.kind === 2 ? `${titleCase(b.type)} made by ${who}` : null;
      case 8: return b.id === id ? `Recalled by the ${who.toLowerCase()}` : null;
      default: return null;
    }
  };
  const steps = [];
  chain.forEach((b, i) => histories[i].forEach((h) => { const t = say(h, b); if (t) steps.push({ t, time: h.time, bad: [6, 8].includes(h.action) }); }));
  steps.sort((a, b) => a.time - b.time);
  const breaches = steps.filter((s) => s.t.startsWith("⚠")).length;

  const label = (ok, name) => `<span class="badge ${ok[0] ? "label-yes" : "label-no"}">${ok[0] ? "✔" : "✘"} ${name}</span>`;
  page.innerHTML = `${BRAND}
    <div class="verdict ${verdict[0]}"><div class="big">${verdict[1]}</div><div>${verdict[2]}</div></div>
    <div class="card">
      <div class="product">${esc(titleCase(product.type))}</div>
      <div class="muted">Batch #${product.id} · ${product.quantity} ${UNIT[product.kind]} · made by ${esc(DC.name(product.creator))}</div>
      <div class="labels">${label(halal, "Halal")} ${label(organic, "Organic")}</div>
      <div class="muted" style="font-size:12px;margin-top:6px">Labels are checked for every farm, feed supplier and processor in the chain.</div>
    </div>
    <div class="card"><h2>Where your ${esc(product.type.toLowerCase())} comes from</h2>
      <h3>Farms</h3><div class="origin">${farms.join("") || '<div class="empty">—</div>'}</div>
      <h3>What the cows ate</h3><div class="origin">${feedHtml.join("") || '<div class="empty">Not declared</div>'}</div>
    </div>
    <div class="card"><h2>Journey</h2>
      <div class="muted" style="margin-bottom:8px">${steps.length} signed steps · ${breaches ? `<b style="color:var(--red)">${breaches} cold-chain problem(s)</b>` : "cold chain unbroken"}</div>
      <ul class="timeline">${steps.map((s) => `<li class="${s.bad ? "bad" : ""}">${esc(s.t)}<div class="t">${fmtDate(s.time)}</div></li>`).join("")}</ul>
    </div>
    <div class="footer-note">Every step above was signed by the company that performed it and recorded on the DairyChain blockchain.
      Nobody, not even the processor, can change it afterwards.<br><span class="mono">Registry ${DC.config.contracts.reg.address}</span></div>`;
}

const id = Number(new URLSearchParams(location.search).get("batch"));
(id ? load(id) : DC.init().then(askForBatch)).catch((e) => (page.textContent = "Could not load: " + e.message));
