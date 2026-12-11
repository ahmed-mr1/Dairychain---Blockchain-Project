// Shared setup used by the tests, the demo and the KPI scripts.
// Deploys the 4 contracts of DairyChain and gives each simulated company its role.
//
//   reg = DairyRegistry      (shared ledger: assets, roles, history, lineage)
//   s1  = MilkCollection     (certifyFarm, deliverMilkLot, recordQualityTest, poolIntoTank)
//   s2  = ColdChain          (initiateHandover, acceptHandover, reportTemperatureBreach)
//   s3  = ProductionRecall   (produceProductBatch, triggerRecall)

const { ethers } = require("hardhat");

// Status / Kind / Action enums, same order as in DairyRegistry.sol
const Status = ["Pending", "Active", "Rejected", "Consumed", "Quarantined", "Recalled"];
const Kind = ["MILK_LOT", "TANK", "PRODUCT"];
const Action = [
  "Delivered", "TestPassed", "TestFailed", "Pooled", "HandoverInitiated",
  "HandoverAccepted", "TemperatureBreach", "Produced", "Recalled",
];

/** Hash of an off-chain document (lab report, vet certificate...). Only the hash goes on-chain. */
const docHash = (text) => ethers.keccak256(ethers.toUtf8Bytes(text));

async function deployConsortium() {
  const [admin, inspector, farmerA, farmerB, farmerC, centre, transporter, processor, retailer, outsider] =
    await ethers.getSigners();

  // 1. Deploy the shared ledger, then the three business smart contracts pointing to it
  const reg = await (await ethers.getContractFactory("DairyRegistry")).deploy(admin.address);
  await reg.waitForDeployment();
  const regAddr = await reg.getAddress();
  const s1 = await (await ethers.getContractFactory("MilkCollection")).deploy(regAddr);
  const s2 = await (await ethers.getContractFactory("ColdChain")).deploy(regAddr);
  const s3 = await (await ethers.getContractFactory("ProductionRecall")).deploy(regAddr);
  await Promise.all([s1.waitForDeployment(), s2.waitForDeployment(), s3.waitForDeployment()]);

  // 2. Register S1, S2, S3 as the only writers of the registry (locked forever after this)
  await (await reg.connect(admin).registerModules(await s1.getAddress(), await s2.getAddress(), await s3.getAddress())).wait();

  // 3. Give each company its role (roles live in the registry)
  const grant = async (r, who) => (await reg.connect(admin).grantRole(await reg[r](), who.address)).wait();
  await grant("INSPECTOR_ROLE", inspector);
  for (const f of [farmerA, farmerB, farmerC]) await grant("FARMER_ROLE", f);
  await grant("CENTRE_ROLE", centre);
  await grant("TRANSPORTER_ROLE", transporter);
  await grant("PROCESSOR_ROLE", processor);
  await grant("RETAILER_ROLE", retailer);

  // 4. Inspector certifies the three farms (vet / herd-health certificate) through S1
  for (const [f, name] of [[farmerA, "A"], [farmerB, "B"], [farmerC, "C"]]) {
    await (await s1.connect(inspector).certifyFarm(f.address, docHash(`vet-certificate-farm-${name}`))).wait();
  }

  return { reg, s1, s2, s3, admin, inspector, farmerA, farmerB, farmerC, centre, transporter, processor, retailer, outsider };
}

/** Returns the id of the batch created by a transaction (reads the registry's BatchCreated event). */
async function createdId(reg, txPromise) {
  const receipt = await (await txPromise).wait();
  for (const log of receipt.logs) {
    try {
      const parsed = reg.interface.parseLog(log);
      if (parsed && parsed.name === "BatchCreated") return Number(parsed.args.id);
    } catch (_) { /* not a registry event */ }
  }
  throw new Error("No BatchCreated event");
}

/**
 * The reference scenario:
 *   Farm A + Farm B -> Tank 1 -> Yogurt, Cheese
 *   Farm C          -> Tank 2 -> Butter
 * Tanks travel centre -> transporter -> processor. Products go to the retailer.
 */
async function runHappyPath(ctx) {
  const { reg, s1, s2, s3, farmerA, farmerB, farmerC, centre, transporter, processor, retailer } = ctx;
  const now = (await ethers.provider.getBlock("latest")).timestamp;
  const in30days = now + 30 * 24 * 3600;

  // S1: deliveries, tests, pooling
  const lotA = await createdId(reg, s1.connect(farmerA).deliverMilkLot(500, centre.address));
  const lotB = await createdId(reg, s1.connect(farmerB).deliverMilkLot(300, centre.address));
  const lotC = await createdId(reg, s1.connect(farmerC).deliverMilkLot(400, centre.address));

  await (await s1.connect(centre).recordQualityTest(lotA, true, docHash("lab-report-A: fat 3.8%, bacteria OK"))).wait();
  await (await s1.connect(centre).recordQualityTest(lotB, true, docHash("lab-report-B: fat 3.5%, bacteria OK"))).wait();
  await (await s1.connect(centre).recordQualityTest(lotC, true, docHash("lab-report-C: fat 4.0%, bacteria OK"))).wait();

  const tank1 = await createdId(reg, s1.connect(centre).poolIntoTank([lotA, lotB]));
  const tank2 = await createdId(reg, s1.connect(centre).poolIntoTank([lotC]));

  // S2: transport
  for (const t of [tank1, tank2]) {
    await (await s2.connect(centre).initiateHandover(t, transporter.address)).wait();
    await (await s2.connect(transporter).acceptHandover(t)).wait();
    await (await s2.connect(transporter).initiateHandover(t, processor.address)).wait();
    await (await s2.connect(processor).acceptHandover(t)).wait();
  }

  // S3: production
  const yogurt = await createdId(reg, s3.connect(processor).produceProductBatch(tank1, "YOGURT", 400, 3000, in30days));
  const cheese = await createdId(reg, s3.connect(processor).produceProductBatch(tank1, "CHEESE", 400, 40, in30days));
  const butter = await createdId(reg, s3.connect(processor).produceProductBatch(tank2, "BUTTER", 400, 18, in30days));

  // S2: delivery to the retailer
  for (const p of [yogurt, cheese, butter]) {
    await (await s2.connect(processor).initiateHandover(p, retailer.address)).wait();
    await (await s2.connect(retailer).acceptHandover(p)).wait();
  }

  return { lotA, lotB, lotC, tank1, tank2, yogurt, cheese, butter, in30days };
}

module.exports = { deployConsortium, runHappyPath, createdId, docHash, Status, Kind, Action };
