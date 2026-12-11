// KPI evaluation of DairyChain. Run with:  npx hardhat run scripts/kpi.js
// Writes results/kpi-results.md and results/kpi-results.json
const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");
const { deployConsortium, runHappyPath, createdId, docHash, Status, Action } = require("../lib/consortium");
const { CentralDb } = require("../lib/centralDb");

const ms = (t0) => Number(process.hrtime.bigint() - t0) / 1e6;
const now = () => process.hrtime.bigint();
const results = {};

async function rejected(fn) {
  try { await (await fn()).wait(); return false; } catch (_) { return true; }
}

/** Builds a bigger chain: `lots` farm deliveries -> `tanks` tanks -> `perTank` products each. */
async function buildChain(ctx, lots, tanks, perTank) {
  const { reg, s1, s2, s3, admin, inspector, centre, processor } = ctx;
  const signers = await ethers.getSigners();
  const farmers = [ctx.farmerA, ctx.farmerB, ctx.farmerC, ...signers.slice(10, 20)];
  for (const f of farmers.slice(3)) {
    if (!(await reg.hasRole(await reg.FARMER_ROLE(), f.address))) {
      await (await reg.connect(admin).grantRole(await reg.FARMER_ROLE(), f.address)).wait();
      await (await s1.connect(inspector).certifyFarm(f.address, docHash("vet-" + f.address))).wait();
    }
  }
  const expiry = (await ethers.provider.getBlock("latest")).timestamp + 30 * 86400;
  const lotIds = [];
  for (let i = 0; i < lots; i++) {
    const f = farmers[i % farmers.length];
    const id = await createdId(reg, s1.connect(f).deliverMilkLot(100, centre.address));
    await (await s1.connect(centre).recordQualityTest(id, true, docHash("lab-" + id))).wait();
    lotIds.push(id);
  }
  const perTankLots = lots / tanks;
  const tankIds = [], productIds = [], productParent = {};
  for (let t = 0; t < tanks; t++) {
    const group = lotIds.slice(t * perTankLots, (t + 1) * perTankLots);
    const tid = await createdId(reg, s1.connect(centre).poolIntoTank(group));
    await (await s2.connect(centre).initiateHandover(tid, processor.address)).wait();
    await (await s2.connect(processor).acceptHandover(tid)).wait();
    tankIds.push({ id: tid, lots: group });
    const litres = Math.floor((perTankLots * 100) / perTank);
    for (let p = 0; p < perTank; p++) {
      const pid = await createdId(reg, s3.connect(processor).produceProductBatch(tid, ["YOGURT", "CHEESE", "BUTTER"][p % 3], litres, 100, expiry));
      productIds.push(pid);
      productParent[pid] = tid;
    }
  }
  return { lotIds, tankIds, productIds, productParent };
}

async function main() {
  // ---------------------------------------------------------------- KPI 1
  console.log("KPI 1  Rule enforcement rate ...");
  {
    const ctx = await deployConsortium();
    const b = await runHappyPath(ctx);
    const { reg, s1, s2, s3, admin, inspector, farmerA, centre, transporter, processor, retailer, outsider } = ctx;
    await (await s3.connect(inspector).triggerRecall(b.lotB, docHash("listeria"))).wait();
    const attacks = [
      ["Centre rewrites a recorded test result (S1)", () => s1.connect(centre).recordQualityTest(b.lotA, false, docHash("x"))],
      ["Retailer transfers a recalled batch (S2)", () => s2.connect(retailer).initiateHandover(b.yogurt, processor.address)],
      ["Outsider injects a milk delivery (S1)", () => s1.connect(outsider).deliverMilkLot(1000, centre.address)],
      ["Outsider records a quality test (S1)", () => s1.connect(outsider).recordQualityTest(b.lotA, true, docHash("x"))],
      ["Farmer records own quality test (S1)", () => s1.connect(farmerA).recordQualityTest(b.lotA, true, docHash("x"))],
      ["Transporter takes custody without handover (S2)", () => s2.connect(transporter).acceptHandover(b.butter)],
      ["Processor moves a batch it does not hold (S2)", () => s2.connect(processor).initiateHandover(b.butter, transporter.address)],
      ["Processor triggers a recall (S3)", () => s3.connect(processor).triggerRecall(b.lotC, docHash("x"))],
      ["Retailer hands over to a non-member (S2)", () => s2.connect(retailer).initiateHandover(b.butter, outsider.address)],
      ["Centre pools an already-consumed lot again (S1)", () => s1.connect(centre).poolIntoTank([b.lotA])],
      ["Processor produces from a consumed tank (S3)", () => s3.connect(processor).produceProductBatch(b.tank2, "BUTTER", 1, 1, b.in30days)],
      ["Admin (no operational role) delivers milk (S1)", () => s1.connect(admin).deliverMilkLot(100, centre.address)],
      ["Admin writes directly to the registry (Registry)", () => reg.connect(admin).setStatus(b.yogurt, 1)],
    ];
    const rows = [];
    let blocked = 0;
    for (const [label, fn] of attacks) {
      const r = await rejected(fn);
      if (r) blocked++;
      rows.push({ attack: label, blocked: r });
    }
    results.ruleEnforcement = { attempted: attacks.length, blocked, rate: blocked / attacks.length, rows };
  }

  // ---------------------------------------------------------------- KPI 2 + 3 + 5
  console.log("KPI 2  Recall precision / KPI 3 trace time / KPI 5 completeness ...");
  const sizes = [
    { name: "small", lots: 20, tanks: 5, perTank: 3 },
    { name: "medium", lots: 60, tanks: 10, perTank: 4 },
    { name: "large", lots: 120, tanks: 20, perTank: 5 },
  ];
  results.recall = [];
  results.traceTime = [];
  for (const s of sizes) {
    const ctx = await deployConsortium();
    const chain = await buildChain(ctx, s.lots, s.tanks, s.perTank);
    const { reg, s3, inspector } = ctx;
    const totalBatches = Number(await reg.batchCount());

    // KPI 3: query latency (average of 20 calls)
    const target = chain.productIds[chain.productIds.length - 1];
    const lotTarget = chain.lotIds[Math.floor(chain.lotIds.length / 2)];
    let t0 = now(); for (let i = 0; i < 20; i++) await reg.traceBack(target); const back = ms(t0) / 20;
    t0 = now(); for (let i = 0; i < 20; i++) await reg.traceForward(lotTarget); const fwd = ms(t0) / 20;
    t0 = now(); for (let i = 0; i < 20; i++) await reg.getHistory(target); const hist = ms(t0) / 20;
    results.traceTime.push({ size: s.name, batches: totalBatches, traceBackMs: back, traceForwardMs: fwd, historyMs: hist });

    // KPI 5: traceability completeness of every product (all required events present on its lineage)
    const required = {
      0: ["Delivered", "TestPassed", "Pooled"],      // milk lot
      1: ["Pooled", "HandoverAccepted", "Produced"], // tank
      2: ["Produced"],                               // product
    };
    let present = 0, expected = 0;
    for (const pid of chain.productIds) {
      for (const id of (await reg.traceBack(pid)).map(Number)) {
        const kind = Number((await reg.getBatch(id)).kind);
        const acts = new Set((await reg.getHistory(id)).map((r) => Action[Number(r.action)]));
        for (const a of required[kind]) { expected++; if (acts.has(a)) present++; }
      }
    }
    if (s.name === "small") results.completeness = { products: chain.productIds.length, eventsExpected: expected, eventsPresent: present, rate: present / expected };

    // KPI 2: recall one contaminated lot. Baseline without lineage = recall every product of that day.
    const tx = await s3.connect(inspector).triggerRecall(lotTarget, docHash("contamination"));
    const rc = await tx.wait();
    let recalledProducts = 0;
    for (const pid of chain.productIds) if (Status[Number((await reg.getBatch(pid)).status)] === "Recalled") recalledProducts++;
    results.recall.push({
      size: s.name, lots: s.lots, tanks: s.tanks, products: chain.productIds.length,
      recalledWithLineage: recalledProducts, recalledWithoutLineage: chain.productIds.length,
      reduction: 1 - recalledProducts / chain.productIds.length, recallGas: Number(rc.gasUsed),
    });
  }

  // ---------------------------------------------------------------- KPI 4 + 6
  console.log("KPI 4  Gas per transaction type / KPI 6 throughput ...");
  {
    const ctx = await deployConsortium();
    const { reg, s1, s2, s3, farmerA, farmerB, centre, transporter, processor, inspector } = ctx;
    const gas = {};
    const g = async (name, p) => { const r = await (await p).wait(); gas[name] = Number(r.gasUsed); return r; };
    const expiry = (await ethers.provider.getBlock("latest")).timestamp + 30 * 86400;
    await g("S1 deliverMilkLot", s1.connect(farmerA).deliverMilkLot(500, centre.address));
    await (await s1.connect(farmerB).deliverMilkLot(300, centre.address)).wait();
    await g("S1 recordQualityTest", s1.connect(centre).recordQualityTest(1, true, docHash("a")));
    await (await s1.connect(centre).recordQualityTest(2, true, docHash("b"))).wait();
    await g("S1 poolIntoTank (2 lots)", s1.connect(centre).poolIntoTank([1, 2]));
    await g("S2 initiateHandover", s2.connect(centre).initiateHandover(3, transporter.address));
    await g("S2 acceptHandover", s2.connect(transporter).acceptHandover(3));
    await (await s2.connect(transporter).initiateHandover(3, processor.address)).wait();
    await (await s2.connect(processor).acceptHandover(3)).wait();
    await g("S3 produceProductBatch", s3.connect(processor).produceProductBatch(3, "YOGURT", 400, 3000, expiry));
    await g("S3 triggerRecall (4 batches)", s3.connect(inspector).triggerRecall(1, docHash("x")));
    const fresh = await createdId(reg, s1.connect(farmerA).deliverMilkLot(100, centre.address));
    await (await s1.connect(centre).recordQualityTest(fresh, true, docHash("c"))).wait();
    const t2 = await createdId(reg, s1.connect(centre).poolIntoTank([fresh]));
    await (await s2.connect(centre).initiateHandover(t2, transporter.address)).wait();
    await g("S2 reportTemperatureBreach", s2.connect(transporter).reportTemperatureBreach(t2, 95, docHash("9.5C")));
    let deployGas = 0;
    const regAddr = await reg.getAddress();
    deployGas += Number(await ethers.provider.estimateGas(await (await ethers.getContractFactory("DairyRegistry")).getDeployTransaction(ctx.admin.address)));
    for (const n of ["MilkCollection", "ColdChain", "ProductionRecall"]) {
      deployGas += Number(await ethers.provider.estimateGas(await (await ethers.getContractFactory(n)).getDeployTransaction(regAddr)));
    }
    gas["(deployment of the 4 contracts, once)"] = deployGas;
    results.gas = gas;

    // throughput: 200 sequential deliveries on the local network
    const N = 200;
    const t0 = now();
    for (let i = 0; i < N; i++) await (await s1.connect(farmerA).deliverMilkLot(10, centre.address)).wait();
    const elapsed = ms(t0);
    results.throughput = { transactions: N, totalMs: elapsed, txPerSecond: N / (elapsed / 1000), avgLatencyMs: elapsed / N };
  }

  // ---------------------------------------------------------------- KPI 7
  console.log("KPI 7  Insider tampering: blockchain vs centralized database ...");
  {
    // Centralized baseline
    const db = new CentralDb();
    const lot = db.insertBatch({ kind: "MILK_LOT", status: "Pending", quantity: 500 });
    db.recordQualityTest(lot, true, "hashA");
    const tank = db.insertBatch({ kind: "TANK", status: "Quarantined", tempBreach: true });
    const product = db.insertBatch({ kind: "PRODUCT", status: "Recalled" });
    const before = JSON.stringify([...db.batches.values()]);
    db.adminUpdate(lot, { status: "Rejected", qualityHash: "hashFAKE" });          // rewrite test
    db.adminUpdate(tank, { status: "Active", tempBreach: false });                  // hide breach
    db.adminUpdate(product, { status: "Active" });                                  // un-recall
    db.adminDeleteAuditEntries((e) => e.id === lot && e.action === "TEST");        // erase trail
    const after = JSON.stringify([...db.batches.values()]);
    const dbSucceeded = before !== after ? 4 : 0;
    const dbDetectedByPartners = db.looksConsistent() ? 0 : 4;

    // Blockchain: the MOST privileged account (consortium admin) tries the same things
    const ctx = await deployConsortium();
    const b = await runHappyPath(ctx);
    const { reg, s1, s2, s3, admin, inspector } = ctx;
    for (const r of ["CENTRE_ROLE", "INSPECTOR_ROLE", "PROCESSOR_ROLE", "TRANSPORTER_ROLE"]) {
      await (await reg.connect(admin).grantRole(await reg[r](), admin.address)).wait(); // admin abuses its power
    }
    await (await s3.connect(inspector).triggerRecall(b.lotB, docHash("listeria"))).wait();
    const bcAttempts = [
      () => s1.connect(admin).recordQualityTest(b.lotA, false, docHash("fake")),        // rewrite test
      () => s2.connect(admin).initiateHandover(b.yogurt, ctx.retailer.address),          // move recalled batch
      () => reg.connect(admin).setStatus(b.yogurt, 1),                                    // un-recall directly
      () => s3.connect(admin).produceProductBatch(b.tank1, "YOGURT", 1, 1, b.in30days),  // use recalled tank
    ];
    let bcBlocked = 0;
    for (const a of bcAttempts) if (await rejected(a)) bcBlocked++;
    // the role abuse itself is publicly visible to every member:
    const grants = await reg.queryFilter(reg.filters.RoleGranted(null, admin.address));
    results.insider = {
      centralized: { attempts: 4, succeeded: dbSucceeded, detectedByOtherCompanies: dbDetectedByPartners },
      blockchain: { attempts: bcAttempts.length, blocked: bcBlocked, roleAbuseVisibleToAll: grants.length > 0, roleGrantsLogged: grants.length },
    };
  }

  // ---------------------------------------------------------------- Output
  const dir = path.join(__dirname, "..", "results");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "kpi-results.json"), JSON.stringify(results, null, 2));
  fs.writeFileSync(path.join(dir, "kpi-results.md"), toMarkdown(results));
  console.log("\n" + toMarkdown(results));
}

const pct = (x) => (100 * x).toFixed(1) + "%";
const f2 = (x) => x.toFixed(2);

function toMarkdown(r) {
  let s = "# DairyChain V0.0 - KPI results\n\n";
  s += "_Measured on a local Hardhat network (single machine, instant block mining). Absolute times are NOT representative of a real multi-node consortium; ratios and enforcement results are._\n\n";

  s += `## KPI 1 - Rule enforcement rate\n\n**${r.ruleEnforcement.blocked}/${r.ruleEnforcement.attempted} invalid or malicious transactions rejected (${pct(r.ruleEnforcement.rate)}).**\n\n| Attempt | Rejected |\n|---|---|\n`;
  for (const x of r.ruleEnforcement.rows) s += `| ${x.attack} | ${x.blocked ? "yes" : "NO"} |\n`;

  s += `\n## KPI 2 - Recall precision (one contaminated farm lot)\n\n| Chain size | Lots | Tanks | Products | Recalled with lineage | Recalled without lineage (whole day) | Unnecessary recalls avoided | Recall gas |\n|---|---|---|---|---|---|---|---|\n`;
  for (const x of r.recall) s += `| ${x.size} | ${x.lots} | ${x.tanks} | ${x.products} | ${x.recalledWithLineage} | ${x.recalledWithoutLineage} | ${pct(x.reduction)} | ${x.recallGas} |\n`;

  s += `\n## KPI 3 - Provenance query time (average of 20 calls)\n\n| Chain size | Batches on ledger | traceBack (ms) | traceForward (ms) | getHistory (ms) |\n|---|---|---|---|---|\n`;
  for (const x of r.traceTime) s += `| ${x.size} | ${x.batches} | ${f2(x.traceBackMs)} | ${f2(x.traceForwardMs)} | ${f2(x.historyMs)} |\n`;

  s += `\n## KPI 4 - Gas per transaction type (cost of using a blockchain)\n\n| Function | Gas used |\n|---|---|\n`;
  for (const [k, v] of Object.entries(r.gas)) s += `| ${k} | ${v.toLocaleString("en-US")} |\n`;

  const c = r.completeness;
  s += `\n## KPI 5 - Traceability completeness\n\n${c.eventsPresent}/${c.eventsExpected} required lifecycle events present across the lineage of ${c.products} products (**${pct(c.rate)}**).\n`;

  const t = r.throughput;
  s += `\n## KPI 6 - Local throughput\n\n${t.transactions} sequential transactions in ${f2(t.totalMs)} ms -> **${f2(t.txPerSecond)} tx/s**, average ${f2(t.avgLatencyMs)} ms per transaction (local node, no network or consensus delay).\n`;

  const i = r.insider;
  s += `\n## KPI 7 - Insider tampering: centralized database vs blockchain\n\n| System | Tampering attempts by most privileged insider | Succeeded | Detected by the other companies |\n|---|---|---|---|\n`;
  s += `| Centralized DB (admin access) | ${i.centralized.attempts} | ${i.centralized.succeeded} | ${i.centralized.detectedByOtherCompanies} |\n`;
  s += `| DairyChain (consortium admin, self-granted roles) | ${i.blockchain.attempts} | ${i.blockchain.attempts - i.blockchain.blocked} | role abuse logged on-chain: ${i.blockchain.roleGrantsLogged} RoleGranted events visible to all members |\n`;
  return s;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
