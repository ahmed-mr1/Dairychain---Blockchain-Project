const { expect } = require("chai");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployConsortium, runHappyPath, createdId, docHash, Status } = require("../lib/consortium");

const ids = (arr) => arr.map(Number).sort((a, b) => a - b);
const statusOf = async (reg, id) => Status[Number((await reg.getBatch(id)).status)];

async function scenarioFixture() {
  const ctx = await deployConsortium();
  const b = await runHappyPath(ctx);
  return { ...ctx, b };
}

/** Delivers, tests and pools one lot of `litres`, returns the tank id (held by the centre). */
async function freshTank(ctx, litres) {
  const { reg, s1, farmerA, centre, b } = ctx;
  const lot = await createdId(reg, s1.connect(farmerA).deliverMilkLot(litres, centre.address, b.herdA, []));
  await s1.connect(centre).recordQualityTest(lot, true, docHash("ok"));
  return createdId(reg, s1.connect(centre).poolIntoTank([lot]));
}

describe("DairyChain core (Registry, S1 MilkCollection, S2 ColdChain, S3 ProductionRecall)", function () {
  // ======================================================================
  describe("0. Architecture", function () {
    it("the list of writer contracts is locked: it cannot be registered again", async function () {
      const { reg, admin } = await loadFixture(scenarioFixture);
      await expect(reg.connect(admin).registerModules([admin.address]))
        .to.be.revertedWithCustomError(reg, "ModulesAlreadyLocked");
    });

    it("nobody, not even the admin, can write to the registry directly", async function () {
      const { reg, admin, b } = await loadFixture(scenarioFixture);
      await expect(reg.connect(admin).setStatus(b.yogurt, 1))
        .to.be.revertedWithCustomError(reg, "NotAModule");
    });
  });

  // ======================================================================
  describe("1. Happy path & traceability", function () {
    it("records the full chain farm -> tank -> product -> retailer", async function () {
      const { reg, retailer, b } = await loadFixture(scenarioFixture);
      for (const p of [b.yogurt, b.cheese, b.butter]) {
        expect((await reg.getBatch(p)).custodian).to.equal(retailer.address);
        expect(await statusOf(reg, p)).to.equal("Active");
      }
      expect(await reg.batchCount()).to.equal(11n); // 3 feed lots, 3 milk lots, 2 tanks, 3 products
    });

    it("traces a yogurt batch back to Farm A and Farm B only", async function () {
      const { reg, b } = await loadFixture(scenarioFixture);
      expect(ids(await reg.traceBack(b.yogurt))).to.deep.equal(ids([b.yogurt, b.tank1, b.lotA, b.lotB, b.feedA, b.feedB]));
    });

    it("traces Farm B forward to every product containing its milk", async function () {
      const { reg, b } = await loadFixture(scenarioFixture);
      expect(ids(await reg.traceForward(b.lotB))).to.deep.equal(ids([b.lotB, b.tank1, b.yogurt, b.cheese]));
    });

    it("keeps a complete signed history per batch", async function () {
      const { reg, centre, transporter, b } = await loadFixture(scenarioFixture);
      const h = await reg.getHistory(b.tank1);
      // Pooled, 2 handovers x (initiate + accept), 2 productions
      expect(h.length).to.equal(7);
      expect(h[1].actor).to.equal(centre.address);      // centre initiated
      expect(h[2].actor).to.equal(transporter.address); // transporter accepted
    });

    it("consumes the tank when all its milk is used", async function () {
      const { reg, b } = await loadFixture(scenarioFixture);
      const t1 = await reg.getBatch(b.tank1);
      expect(t1.remaining).to.equal(0n);
      expect(Status[Number(t1.status)]).to.equal("Consumed");
    });
  });

  // ======================================================================
  describe("2. Business rules", function () {
    it("S1 refuses milk from a farm without a health certificate", async function () {
      const { reg, s1, admin, centre, outsider, b } = await loadFixture(scenarioFixture);
      await reg.connect(admin).grantRole(await reg.FARMER_ROLE(), outsider.address); // farmer, but not certified
      await expect(s1.connect(outsider).deliverMilkLot(100, centre.address, b.herdA, []))
        .to.be.revertedWithCustomError(s1, "FarmNotCertified");
    });

    it("S1 refuses to pool rejected milk", async function () {
      const { reg, s1, farmerA, centre, b } = await loadFixture(scenarioFixture);
      const lot = await createdId(reg, s1.connect(farmerA).deliverMilkLot(200, centre.address, b.herdA, []));
      await s1.connect(centre).recordQualityTest(lot, false, docHash("antibiotics detected"));
      await expect(s1.connect(centre).poolIntoTank([lot]))
        .to.be.revertedWithCustomError(s1, "InvalidStatus");
    });

    it("S3 refuses to use more milk than the tank contains (anti-dilution)", async function () {
      const ctx = await loadFixture(scenarioFixture);
      const { s2, s3, centre, processor } = ctx;
      const tank = await freshTank(ctx, 100);
      await s2.connect(centre).initiateHandover(tank, processor.address);
      await s2.connect(processor).acceptHandover(tank);
      await expect(s3.connect(processor).produceProductBatch(tank, "YOGURT", 150, 500, ctx.b.in30days))
        .to.be.revertedWithCustomError(s3, "InsufficientMilk");
    });

    it("S2 refuses to transfer an expired product", async function () {
      const { s2, retailer, processor, b } = await loadFixture(scenarioFixture);
      await time.increase(31 * 24 * 3600);
      await expect(s2.connect(retailer).initiateHandover(b.yogurt, processor.address))
        .to.be.revertedWithCustomError(s2, "BatchExpired");
    });

    it("S2 refuses a handover to an account that is not a consortium member", async function () {
      const { s2, retailer, outsider, b } = await loadFixture(scenarioFixture);
      await expect(s2.connect(retailer).initiateHandover(b.yogurt, outsider.address))
        .to.be.revertedWithCustomError(s2, "ReceiverNotParticipant");
    });

    it("S2 quarantines a batch after a temperature breach and S3 refuses to process it", async function () {
      const ctx = await loadFixture(scenarioFixture);
      const { reg, s2, s3, centre, processor } = ctx;
      const tank = await freshTank(ctx, 100);
      await s2.connect(centre).initiateHandover(tank, processor.address);
      await s2.connect(processor).acceptHandover(tank);
      // processor measures 9.5 C on arrival (milk must stay <= 4 C)
      await s2.connect(processor).reportTemperatureBreach(tank, 95, docHash("probe reading 9.5C"));
      expect(await statusOf(reg, tank)).to.equal("Quarantined");
      await expect(s3.connect(processor).produceProductBatch(tank, "YOGURT", 50, 100, ctx.b.in30days))
        .to.be.revertedWithCustomError(s3, "InvalidStatus");
    });
  });

  // ======================================================================
  describe("3. Recall", function () {
    it("S3 recalls exactly the products made from Farm B's milk, butter stays on sale", async function () {
      const { reg, s3, inspector, b } = await loadFixture(scenarioFixture);
      await expect(s3.connect(inspector).triggerRecall(b.lotB, docHash("listeria in farm B sample")))
        .to.emit(s3, "RecallTriggered").withArgs(b.lotB, docHash("listeria in farm B sample"), 4);
      for (const id of [b.lotB, b.tank1, b.yogurt, b.cheese]) expect(await statusOf(reg, id)).to.equal("Recalled");
      expect(await statusOf(reg, b.butter)).to.equal("Active");
    });

    it("only the inspector can trigger a recall", async function () {
      const { s3, processor, b } = await loadFixture(scenarioFixture);
      await expect(s3.connect(processor).triggerRecall(b.lotB, docHash("x")))
        .to.be.revertedWithCustomError(s3, "AccessControlUnauthorizedAccount");
    });
  });

  // ======================================================================
  describe("4. Attacks (must all fail)", function () {
    it("A1: centre cannot rewrite a quality test after a payment dispute", async function () {
      const { s1, centre, b } = await loadFixture(scenarioFixture);
      await expect(s1.connect(centre).recordQualityTest(b.lotA, false, docHash("changed my mind")))
        .to.be.revertedWithCustomError(s1, "InvalidStatus");
    });

    it("A2: transporter cannot hide a reported temperature breach", async function () {
      const ctx = await loadFixture(scenarioFixture);
      const { reg, s2, centre, transporter, processor } = ctx;
      const tank = await freshTank(ctx, 100);
      await s2.connect(centre).initiateHandover(tank, transporter.address);
      await s2.connect(transporter).acceptHandover(tank);
      await s2.connect(transporter).reportTemperatureBreach(tank, 80, docHash("truck sensor 8.0C"));
      // Transporter now tries to pass the warm milk on as if nothing happened
      await expect(s2.connect(transporter).initiateHandover(tank, processor.address))
        .to.be.revertedWithCustomError(s2, "InvalidStatus");
      const h = await reg.getHistory(tank);
      expect(h.some((r) => Number(r.action) === 6)).to.equal(true); // breach permanently recorded
    });

    it("A3: retailer cannot pass on a recalled batch", async function () {
      const { s2, s3, inspector, retailer, processor, b } = await loadFixture(scenarioFixture);
      await s3.connect(inspector).triggerRecall(b.lotB, docHash("listeria"));
      await expect(s2.connect(retailer).initiateHandover(b.yogurt, processor.address))
        .to.be.revertedWithCustomError(s2, "InvalidStatus");
    });

    it("A4: an outsider cannot forge a milk delivery or a test", async function () {
      const { s1, outsider, centre, b } = await loadFixture(scenarioFixture);
      await expect(s1.connect(outsider).deliverMilkLot(1000, centre.address, b.herdA, []))
        .to.be.revertedWithCustomError(s1, "AccessControlUnauthorizedAccount");
      await expect(s1.connect(outsider).recordQualityTest(b.lotA, true, docHash("fake")))
        .to.be.revertedWithCustomError(s1, "AccessControlUnauthorizedAccount");
    });

    it("A5: nobody can take custody without the custodian's handover", async function () {
      const { s2, transporter, b } = await loadFixture(scenarioFixture);
      await expect(s2.connect(transporter).acceptHandover(b.butter))
        .to.be.revertedWithCustomError(s2, "NotPendingReceiver");
    });

    it("A6: a non-custodian cannot move someone else's batch", async function () {
      const { s2, processor, transporter, b } = await loadFixture(scenarioFixture);
      await expect(s2.connect(processor).initiateHandover(b.butter, transporter.address))
        .to.be.revertedWithCustomError(s2, "NotCustodian");
    });

    it("A7: a farmer cannot record their own quality test", async function () {
      const { reg, s1, farmerA, centre, b } = await loadFixture(scenarioFixture);
      const lot = await createdId(reg, s1.connect(farmerA).deliverMilkLot(100, centre.address, b.herdA, []));
      await expect(s1.connect(farmerA).recordQualityTest(lot, true, docHash("trust me")))
        .to.be.revertedWithCustomError(s1, "AccessControlUnauthorizedAccount");
    });

    it("A8: a recalled batch in transit cannot be accepted by the receiver", async function () {
      const { s2, s3, inspector, retailer, processor, b } = await loadFixture(scenarioFixture);
      await s2.connect(retailer).initiateHandover(b.butter, processor.address);
      await s3.connect(inspector).triggerRecall(b.lotC, docHash("aflatoxin in feed farm C"));
      await expect(s2.connect(processor).acceptHandover(b.butter))
        .to.be.revertedWithCustomError(s2, "InvalidStatus");
    });
  });
});
