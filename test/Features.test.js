const { expect } = require("chai");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployConsortium, runHappyPath, createdId, docHash, Status, HALAL, ORGANIC, DAY } = require("../lib/consortium");

const ids = (arr) => arr.map(Number).sort((a, b) => a - b);
const statusOf = async (reg, id) => Status[Number((await reg.getBatch(id)).status)];

async function scenarioFixture() {
  const ctx = await deployConsortium();
  const b = await runHappyPath(ctx);
  return { ...ctx, b };
}

describe("Farm inputs: feed, herds, vet treatments, disease, certification", function () {
  // ======================================================================
  describe("Feed traceability (S5 FeedSupply)", function () {
    it("a yogurt traces back to the feed lots eaten by the cows", async function () {
      const { reg, b } = await loadFixture(scenarioFixture);
      const back = ids(await reg.traceBack(b.yogurt));
      expect(back).to.include(b.feedA);
      expect(back).to.include(b.feedB);
      expect(back).to.not.include(b.feedC);
    });

    it("recalling a contaminated feed lot recalls every product made from that milk", async function () {
      const { reg, s3, inspector, b } = await loadFixture(scenarioFixture);
      await expect(s3.connect(inspector).triggerRecall(b.feedB, docHash("aflatoxin in feed lot F2")))
        .to.emit(s3, "RecallTriggered").withArgs(b.feedB, docHash("aflatoxin in feed lot F2"), 5);
      for (const id of [b.feedB, b.lotB, b.tank1, b.yogurt, b.cheese]) expect(await statusOf(reg, id)).to.equal("Recalled");
      expect(await statusOf(reg, b.butter)).to.equal("Active");
    });

    it("a recalled feed lot cannot be declared in a new delivery", async function () {
      const { s1, s3, inspector, farmerB, centre, b } = await loadFixture(scenarioFixture);
      await s3.connect(inspector).triggerRecall(b.feedB, docHash("aflatoxin"));
      await expect(s1.connect(farmerB).deliverMilkLot(100, centre.address, b.herdB, [b.feedB]))
        .to.be.revertedWithCustomError(s1, "InvalidStatus");
    });

    it("a farm cannot declare feed it never received", async function () {
      const { s1, farmerA, centre, b } = await loadFixture(scenarioFixture);
      await expect(s1.connect(farmerA).deliverMilkLot(100, centre.address, b.herdA, [b.feedB]))
        .to.be.revertedWithCustomError(s1, "NotCustodian");
    });

    it("only a feed supplier can register feed", async function () {
      const { s5, farmerA } = await loadFixture(scenarioFixture);
      await expect(s5.connect(farmerA).produceFeedLot(100, "Hay", docHash("x")))
        .to.be.revertedWithCustomError(s5, "AccessControlUnauthorizedAccount");
    });
  });

  // ======================================================================
  describe("Herds and vet treatments (S4 FarmHealth)", function () {
    it("milk is refused during an antibiotic withdrawal period, and accepted after it", async function () {
      const { s1, s4, vet, farmerA, centre, b } = await loadFixture(scenarioFixture);
      await s4.connect(vet).recordTreatment(b.herdA, 4, docHash("penicillin, 4 days withdrawal"));
      await expect(s1.connect(farmerA).deliverMilkLot(100, centre.address, b.herdA, []))
        .to.be.revertedWithCustomError(s1, "WithdrawalPeriod");
      await time.increase(5 * DAY);
      await expect(s1.connect(farmerA).deliverMilkLot(100, centre.address, b.herdA, [])).to.not.be.reverted;
    });

    it("a farm cannot deliver milk from another farm's herd", async function () {
      const { s1, farmerA, centre, b } = await loadFixture(scenarioFixture);
      await expect(s1.connect(farmerA).deliverMilkLot(100, centre.address, b.herdB, []))
        .to.be.revertedWithCustomError(s1, "HerdNotOwned");
    });

    it("only a vet can record a treatment", async function () {
      const { s4, farmerA, b } = await loadFixture(scenarioFixture);
      await expect(s4.connect(farmerA).recordTreatment(b.herdA, 0, docHash("x")))
        .to.be.revertedWithCustomError(s4, "AccessControlUnauthorizedAccount");
    });

    it("keeps the health history of a herd", async function () {
      const { s4, vet, b } = await loadFixture(scenarioFixture);
      await s4.connect(vet).recordTreatment(b.herdC, 3, docHash("treatment"));
      await s4.connect(vet).recordDiseaseTest(b.herdC, false, docHash("brucellosis test negative"));
      const recs = await s4.getHealthRecords(b.herdC);
      expect(recs.length).to.equal(2);
      expect(recs[0].vet).to.equal(vet.address);
    });
  });

  // ======================================================================
  describe("Disease alerts (S4 + S3)", function () {
    it("a positive disease test blocks the herd until a negative test", async function () {
      const { s1, s4, vet, farmerB, centre, b } = await loadFixture(scenarioFixture);
      await s4.connect(vet).recordDiseaseTest(b.herdB, true, docHash("brucellosis positive"));
      await expect(s1.connect(farmerB).deliverMilkLot(100, centre.address, b.herdB, []))
        .to.be.revertedWithCustomError(s1, "HerdInfected");
      await s4.connect(vet).recordDiseaseTest(b.herdB, false, docHash("brucellosis negative"));
      await expect(s1.connect(farmerB).deliverMilkLot(100, centre.address, b.herdB, [])).to.not.be.reverted;
    });

    it("the inspector recalls all milk of an infected herd since a date", async function () {
      const { reg, s3, inspector, b } = await loadFixture(scenarioFixture);
      await expect(s3.connect(inspector).recallHerdLots(b.herdB, 0, docHash("brucellosis outbreak")))
        .to.emit(s3, "HerdRecallTriggered");
      for (const id of [b.lotB, b.tank1, b.yogurt, b.cheese]) expect(await statusOf(reg, id)).to.equal("Recalled");
      expect(await statusOf(reg, b.butter)).to.equal("Active");
    });
  });

  // ======================================================================
  describe("Certification (S6)", function () {
    it("the butter is organic: every company in its chain is certified", async function () {
      const { s6, b } = await loadFixture(scenarioFixture);
      const [ok] = await s6.checkBatch(b.butter, ORGANIC);
      expect(ok).to.equal(true);
    });

    it("the yogurt is not organic, and the check names the batch that breaks the chain", async function () {
      const { reg, s6, farmerA, farmerB, b } = await loadFixture(scenarioFixture);
      const [ok, failing] = await s6.checkBatch(b.yogurt, ORGANIC);
      expect(ok).to.equal(false);
      expect([farmerA.address, farmerB.address]).to.include((await reg.getBatch(failing)).creator);
    });

    it("revoking a farm's halal certificate removes the halal label from its products", async function () {
      const { s6, certifier, farmerA, b } = await loadFixture(scenarioFixture);
      expect((await s6.checkBatch(b.yogurt, HALAL))[0]).to.equal(true);
      await s6.connect(certifier).revokeCertificate(farmerA.address, HALAL);
      expect((await s6.checkBatch(b.yogurt, HALAL))[0]).to.equal(false);
      expect((await s6.checkBatch(b.butter, HALAL))[0]).to.equal(true);
    });

    it("only a certification body can issue a certificate", async function () {
      const { s6, farmerA } = await loadFixture(scenarioFixture);
      await expect(s6.connect(farmerA).issueCertificate(farmerA.address, ORGANIC, docHash("fake"), 9999999999))
        .to.be.revertedWithCustomError(s6, "AccessControlUnauthorizedAccount");
    });
  });
});
