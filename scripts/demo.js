// Narrated demo of DairyChain. Run with:  npx hardhat run scripts/demo.js
const { deployConsortium, runHappyPath, docHash, Status, Kind, Action } = require("../lib/consortium");

const line = () => console.log("-".repeat(72));
const title = (t) => { console.log(); line(); console.log(t); line(); };

async function show(reg, id, names) {
  const b = await reg.getBatch(id);
  console.log(
    `  #${id} ${Kind[Number(b.kind)].padEnd(8)} ${b.productType.padEnd(8)} qty=${String(b.quantity).padEnd(5)}` +
    ` status=${Status[Number(b.status)].padEnd(11)} holder=${names[b.custodian] || b.custodian}`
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
  title("1. Consortium set-up: 1 shared registry + 3 smart contracts");
  const ctx = await deployConsortium();
  const { reg, s1, s2, s3, inspector, centre, transporter, processor, retailer, outsider, farmerA } = ctx;
  const names = {};
  for (const k of ["admin", "inspector", "farmerA", "farmerB", "farmerC", "centre", "transporter", "processor", "retailer", "outsider"]) {
    names[ctx[k].address] = k;
  }
  console.log(`  DairyRegistry       (shared ledger) at ${await reg.getAddress()}`);
  console.log(`  S1 MilkCollection                   at ${await s1.getAddress()}`);
  console.log(`  S2 ColdChain                        at ${await s2.getAddress()}`);
  console.log(`  S3 ProductionRecall                 at ${await s3.getAddress()}`);
  console.log("  S1, S2, S3 registered as the only writers of the registry (locked)");
  console.log("  Roles granted: 3 farmers, 1 collection centre, 1 transporter, 1 processor, 1 retailer, 1 inspector");
  console.log("  Inspector registered a health certificate (hash) for each farm via S1");

  title("2. Normal operations (S1 collect -> S2 transport -> S3 produce -> S2 deliver)");
  const b = await runHappyPath(ctx);
  for (let id = 1; id <= Number(await reg.batchCount()); id++) await show(reg, id, names);

  title("3. Provenance: where does this yogurt come from?  (registry.traceBack)");
  const back = (await reg.traceBack(b.yogurt)).map(Number);
  console.log(`  traceBack(yogurt #${b.yogurt}) -> batches ${back.join(", ")}`);
  for (const id of back) await show(reg, id, names);

  title("4. Full signed history of Tank 1  (registry.getHistory)");
  for (const r of await reg.getHistory(b.tank1)) {
    console.log(`  ${Action[Number(r.action)].padEnd(18)} by ${names[r.actor].padEnd(11)} at t=${r.timestamp}`);
  }

  title("5. Food-safety alert: Farm B's milk sample tests positive for listeria  (S3)");
  const fwd = (await reg.traceForward(b.lotB)).map(Number);
  console.log(`  traceForward(lot B #${b.lotB}) -> batches ${fwd.join(", ")}`);
  const rcpt = await (await s3.connect(inspector).triggerRecall(b.lotB, docHash("listeria in farm B sample"))).wait();
  console.log(`  Inspector triggered ONE recall transaction on S3 (gas used: ${rcpt.gasUsed})`);
  for (const id of [b.lotB, b.tank1, b.yogurt, b.cheese, b.butter]) await show(reg, id, names);
  console.log("  => Yogurt and cheese are recalled; butter (Farm C only) stays on sale.");

  title("6. Attacks: participants try to cheat");
  await attempt("Centre rewrites Farm A's test result to 'failed' (to pay less)", "S1",
    () => s1.connect(centre).recordQualityTest(b.lotA, false, docHash("changed")));
  await attempt("Retailer passes the recalled yogurt on to another member", "S2",
    () => s2.connect(retailer).initiateHandover(b.yogurt, processor.address));
  await attempt("Outsider (no role) injects a fake 1000 L milk delivery", "S1",
    () => s1.connect(outsider).deliverMilkLot(1000, centre.address));
  await attempt("Farmer A records his own quality test", "S1",
    () => s1.connect(farmerA).recordQualityTest(b.lotA, true, docHash("trust me")));
  await attempt("Transporter grabs the butter without a handover", "S2",
    () => s2.connect(transporter).acceptHandover(b.butter));
  await attempt("Admin writes directly to the registry, bypassing S1-S3", "DairyRegistry",
    () => reg.connect(ctx.admin).setStatus(b.yogurt, 1));

  title("Demo finished");
  console.log("  Every honest action was recorded with its signer; every cheating attempt was refused.\n");
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
