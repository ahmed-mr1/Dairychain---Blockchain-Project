// Deploys DairyChain and gives each company its role. Used by the tests, the demo,
// the KPI script and the website.
//
//   reg  = DairyRegistry     shared ledger (batches, roles, history, lineage)
//   s1   = MilkCollection    certifyFarm, deliverMilkLot, recordQualityTest, poolIntoTank
//   s2   = ColdChain         initiateHandover, acceptHandover, reportTemperatureBreach
//   s3   = ProductionRecall  produceProductBatch, triggerRecall, recallHerdLots
//   s4   = FarmHealth        registerHerd, recordTreatment, recordDiseaseTest
//   s5   = FeedSupply        produceFeedLot
//   s6   = Certification     issueCertificate, revokeCertificate, checkBatch

const { ethers } = require("hardhat");

const Status = ["Pending", "Active", "Rejected", "Consumed", "Quarantined", "Recalled"];
const Kind = ["MILK_LOT", "TANK", "PRODUCT", "FEED_LOT"];
const Action = [
  "Delivered", "TestPassed", "TestFailed", "Pooled", "HandoverInitiated",
  "HandoverAccepted", "TemperatureBreach", "Produced", "Recalled", "FeedProduced", "FeedUsed",
];

const docHash = (text) => ethers.keccak256(ethers.toUtf8Bytes(text));
const HALAL = docHash("HALAL");
const ORGANIC = docHash("ORGANIC");
const DAY = 24 * 3600;

const ACCOUNT_NAMES = [
  "admin", "inspector", "farmerA", "farmerB", "farmerC", "centre", "transporter",
  "processor", "retailer", "outsider", "feedSupplier", "vet", "certifier",
];

async function deployConsortium() {
  const signers = await ethers.getSigners();
  const acc = {};
  ACCOUNT_NAMES.forEach((name, i) => (acc[name] = signers[i]));
  const { admin, inspector, farmerA, farmerB, farmerC, centre, transporter, processor, retailer,
          feedSupplier, vet, certifier } = acc;

  const deploy = async (name, ...args) => {
    const c = await (await ethers.getContractFactory(name)).deploy(...args);
    await c.waitForDeployment();
    return c;
  };

  // 1. Shared ledger, then the business contracts
  const reg = await deploy("DairyRegistry", admin.address);
  const r = await reg.getAddress();
  const s4 = await deploy("FarmHealth", r);
  const s1 = await deploy("MilkCollection", r, await s4.getAddress());
  const s2 = await deploy("ColdChain", r);
  const s3 = await deploy("ProductionRecall", r, await s1.getAddress());
  const s5 = await deploy("FeedSupply", r);
  const s6 = await deploy("Certification", r);

  // 2. Only S1, S2, S3 and S5 write batches to the registry (list locked after this)
  await (await reg.connect(admin).registerModules([
    await s1.getAddress(), await s2.getAddress(), await s3.getAddress(), await s5.getAddress(),
  ])).wait();

  // 3. Roles
  const grant = async (role, who) => (await reg.connect(admin).grantRole(await reg[role](), who.address)).wait();
  await grant("INSPECTOR_ROLE", inspector);
  for (const f of [farmerA, farmerB, farmerC]) await grant("FARMER_ROLE", f);
  await grant("CENTRE_ROLE", centre);
  await grant("TRANSPORTER_ROLE", transporter);
  await grant("PROCESSOR_ROLE", processor);
  await grant("RETAILER_ROLE", retailer);
  await grant("FEED_SUPPLIER_ROLE", feedSupplier);
  await grant("VET_ROLE", vet);
  await grant("CERTIFIER_ROLE", certifier);

  // 4. Inspector certifies the three farms
  for (const [f, name] of [[farmerA, "A"], [farmerB, "B"], [farmerC, "C"]]) {
    await (await s1.connect(inspector).certifyFarm(f.address, docHash(`vet-certificate-farm-${name}`))).wait();
  }

  return { reg, s1, s2, s3, s4, s5, s6, ...acc };
}

/** Id of the batch created by a transaction (from the registry's BatchCreated event). */
async function createdId(reg, txPromise) {
  const receipt = await (await txPromise).wait();
  for (const log of receipt.logs) {
    try {
      const parsed = reg.interface.parseLog(log);
      if (parsed && parsed.name === "BatchCreated") return Number(parsed.args.id);
    } catch (_) { /* other contract's event */ }
  }
  throw new Error("No BatchCreated event");
}

/** Id of the herd created by registerHerd. */
async function createdHerd(s4, txPromise) {
  const receipt = await (await txPromise).wait();
  for (const log of receipt.logs) {
    try {
      const parsed = s4.interface.parseLog(log);
      if (parsed && parsed.name === "HerdRegistered") return Number(parsed.args.herdId);
    } catch (_) {}
  }
  throw new Error("No HerdRegistered event");
}

/** Holder gives a batch to receiver (two signatures). */
async function handover(s2, id, from, to) {
  await (await s2.connect(from).initiateHandover(id, to.address)).wait();
  await (await s2.connect(to).acceptHandover(id)).wait();
}

/**
 * Reference scenario:
 *   Feed F1 -> Farm A (herd 1) -> lot A --+
 *   Feed F2 -> Farm B (herd 2) -> lot B --+--> Tank 1 -> Yogurt, Cheese
 *   Feed F3 -> Farm C (herd 3) -> lot C -----> Tank 2 -> Butter
 * Certificates: HALAL for every company; ORGANIC only for Farm C, the feed supplier and
 * the processor (so only the butter is organic).
 */
async function runHappyPath(ctx) {
  const { reg, s1, s2, s3, s4, s5, s6, farmerA, farmerB, farmerC, centre, transporter, processor,
          retailer, feedSupplier, certifier } = ctx;
  const now = (await ethers.provider.getBlock("latest")).timestamp;
  const in30days = now + 30 * DAY;
  const in1year = now + 365 * DAY;

  // Certificates
  for (const who of [farmerA, farmerB, farmerC, feedSupplier, processor]) {
    await (await s6.connect(certifier).issueCertificate(who.address, HALAL, docHash(`halal-${who.address}`), in1year)).wait();
  }
  for (const who of [farmerC, feedSupplier, processor]) {
    await (await s6.connect(certifier).issueCertificate(who.address, ORGANIC, docHash(`organic-${who.address}`), in1year)).wait();
  }

  // Herds
  const herdA = await createdHerd(s4, s4.connect(farmerA).registerHerd(40, "Holstein cows"));
  const herdB = await createdHerd(s4, s4.connect(farmerB).registerHerd(25, "Holstein cows"));
  const herdC = await createdHerd(s4, s4.connect(farmerC).registerHerd(30, "Brown Swiss cows"));

  // Feed lots, delivered to the farms
  const feedA = await createdId(reg, s5.connect(feedSupplier).produceFeedLot(2000, "Corn silage", docHash("feed-analysis-F1")));
  const feedB = await createdId(reg, s5.connect(feedSupplier).produceFeedLot(1500, "Hay", docHash("feed-analysis-F2")));
  const feedC = await createdId(reg, s5.connect(feedSupplier).produceFeedLot(1800, "Organic barley", docHash("feed-analysis-F3")));
  await handover(s2, feedA, feedSupplier, farmerA);
  await handover(s2, feedB, feedSupplier, farmerB);
  await handover(s2, feedC, feedSupplier, farmerC);

  // S1: deliveries, tests, pooling
  const lotA = await createdId(reg, s1.connect(farmerA).deliverMilkLot(500, centre.address, herdA, [feedA]));
  const lotB = await createdId(reg, s1.connect(farmerB).deliverMilkLot(300, centre.address, herdB, [feedB]));
  const lotC = await createdId(reg, s1.connect(farmerC).deliverMilkLot(400, centre.address, herdC, [feedC]));
  await (await s1.connect(centre).recordQualityTest(lotA, true, docHash("lab-report-A: fat 3.8%, bacteria OK"))).wait();
  await (await s1.connect(centre).recordQualityTest(lotB, true, docHash("lab-report-B: fat 3.5%, bacteria OK"))).wait();
  await (await s1.connect(centre).recordQualityTest(lotC, true, docHash("lab-report-C: fat 4.0%, bacteria OK"))).wait();
  const tank1 = await createdId(reg, s1.connect(centre).poolIntoTank([lotA, lotB]));
  const tank2 = await createdId(reg, s1.connect(centre).poolIntoTank([lotC]));

  // S2: transport
  for (const t of [tank1, tank2]) {
    await handover(s2, t, centre, transporter);
    await handover(s2, t, transporter, processor);
  }

  // S3: production
  const yogurt = await createdId(reg, s3.connect(processor).produceProductBatch(tank1, "YOGURT", 400, 3000, in30days));
  const cheese = await createdId(reg, s3.connect(processor).produceProductBatch(tank1, "CHEESE", 400, 40, in30days));
  const butter = await createdId(reg, s3.connect(processor).produceProductBatch(tank2, "BUTTER", 400, 18, in30days));

  // S2: delivery to the retailer
  for (const p of [yogurt, cheese, butter]) await handover(s2, p, processor, retailer);

  return { herdA, herdB, herdC, feedA, feedB, feedC, lotA, lotB, lotC, tank1, tank2, yogurt, cheese, butter, in30days };
}

module.exports = {
  deployConsortium, runHappyPath, createdId, createdHerd, handover, docHash,
  Status, Kind, Action, HALAL, ORGANIC, DAY, ACCOUNT_NAMES,
};
