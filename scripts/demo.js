// Narrated demo of DairyChain. Run with:  npx hardhat run scripts/demo.js
const { time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployConsortium, runHappyPath, docHash, Status, Kind, Action, HALAL, ORGANIC, DAY } = require("../lib/consortium");

const line = () => console.log("-".repeat(78));
const title = (t) => { console.log(); line(); console.log(t); line(); };

async function show(reg, id, names) {
  const b = await reg.getBatch(id);
  console.log(
    `  #${String(id).padEnd(2)} ${Kind[Number(b.kind)].padEnd(8)} ${b.productType.padEnd(15)} qty=${String(b.quantity).padEnd(5)}` +
    ` ${Status[Number(b.status)].padEnd(11)} holder=${names[b.custodian] || b.custodian}`
  );
}

async function attempt(label, contractName, fn) {
  try {
    await (await fn()).wait();
    console.log(`  [!!] ${label} -> ACCEPTED (unexpected)`);
  } catch (e) {
    let reason = e.shortMessage || e.message;
    const m = /custom error '([^']+)'/.exec(e.message || "");
    if (m) reason = m[1].split("(")[0];
    console.log(`  [OK] ${label}\n       -> REJECTED by ${contractName}: ${reason}`);
  }
}

async function main() {
  title("1. Set-up: 1 shared registry + 6 smart contracts");
  const ctx = await deployConsortium();
  const { reg, s1, s2, s3, s4, s5, s6, inspector, vet, centre, transporter, processor, retailer,
          outsider, farmerA, farmerB, admin } = ctx;
  const names = {};
  for (const k of Object.keys(ctx)) if (ctx[k] && ctx[k].address) names[ctx[k].address] = k;
  for (const [label, c] of [["DairyRegistry (shared ledger)", reg], ["S1 MilkCollection", s1], ["S2 ColdChain", s2],
    ["S3 ProductionRecall", s3], ["S4 FarmHealth", s4], ["S5 FeedSupply", s5], ["S6 Certification", s6]]) {
    console.log(`  ${label.padEnd(30)} ${await c.getAddress()}`);
  }

  title("2. Normal day: feed -> farms -> centre -> transport -> processor -> retailer");
  const b = await runHappyPath(ctx);
  for (let id = 1; id <= Number(await reg.batchCount()); id++) await show(reg, id, names);

  title("3. Provenance of the yogurt (registry.traceBack): milk lots AND the feed the cows ate");
  for (const id of (await reg.traceBack(b.yogurt)).map(Number)) await show(reg, id, names);

  title("4. Labels checked over the whole chain (S6 Certification)");
  for (const [n, id] of [["Yogurt", b.yogurt], ["Cheese", b.cheese], ["Butter", b.butter]]) {
    const halal = (await s6.checkBatch(id, HALAL))[0];
    const organic = (await s6.checkBatch(id, ORGANIC))[0];
    console.log(`  ${n.padEnd(7)} halal: ${halal ? "yes" : "no "}   organic: ${organic ? "yes" : "no"}`);
  }

  title("5. Vet treatment (S4): Farm A's herd receives an antibiotic, 4 days withdrawal");
  await (await s4.connect(vet).recordTreatment(b.herdA, 4, docHash("penicillin"))).wait();
  await attempt("Farm A delivers milk the next day", "S1",
    () => s1.connect(farmerA).deliverMilkLot(200, centre.address, b.herdA, []));
  await time.increase(5 * DAY);
  await (await s1.connect(farmerA).deliverMilkLot(200, centre.address, b.herdA, [])).wait();
  console.log("  After the withdrawal period, Farm A's milk is accepted again.");

  title("6. Disease alert (S4): brucellosis detected in Farm B's herd");
  await (await s4.connect(vet).recordDiseaseTest(b.herdB, true, docHash("brucellosis positive"))).wait();
  await attempt("Farm B delivers milk from the infected herd", "S1",
    () => s1.connect(farmerB).deliverMilkLot(100, centre.address, b.herdB, []));

  title("7. Contaminated feed (S3): aflatoxin found in feed lot F2, eaten by Farm B's cows");
  const fwd = (await reg.traceForward(b.feedB)).map(Number);
  console.log(`  traceForward(feed F2 #${b.feedB}) -> batches ${fwd.join(", ")}`);
  const rcpt = await (await s3.connect(inspector).triggerRecall(b.feedB, docHash("aflatoxin in feed F2"))).wait();
  console.log(`  ONE recall transaction (gas used: ${rcpt.gasUsed})`);
  for (const id of [b.feedB, b.lotB, b.tank1, b.yogurt, b.cheese, b.butter]) await show(reg, id, names);
  console.log("  => Yogurt and cheese recalled; butter (Farm C, other feed) stays on sale.");

  title("8. Attacks: participants try to cheat");
  await attempt("Centre rewrites Farm A's test result", "S1",
    () => s1.connect(centre).recordQualityTest(b.lotA, false, docHash("changed")));
  await attempt("Retailer passes the recalled yogurt on", "S2",
    () => s2.connect(retailer).initiateHandover(b.yogurt, processor.address));
  await attempt("Outsider injects a fake milk delivery", "S1",
    () => s1.connect(outsider).deliverMilkLot(1000, centre.address, b.herdA, []));
  await attempt("Farm A records its own vet treatment", "S4",
    () => s4.connect(farmerA).recordTreatment(b.herdA, 0, docHash("fake")));
  await attempt("Transporter grabs the butter without a handover", "S2",
    () => s2.connect(transporter).acceptHandover(b.butter));
  await attempt("Admin gives itself the inspector role", "DairyRegistry",
    async () => reg.connect(admin).grantRole(await reg.INSPECTOR_ROLE(), admin.address));

  title("Demo finished");
  console.log("  Every honest action was recorded with its signer; every cheating attempt was refused.\n");
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
