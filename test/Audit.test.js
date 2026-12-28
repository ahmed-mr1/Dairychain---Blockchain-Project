// Audit: the 4 threats found in the first version (see audit/v0-audited) are now blocked.
const { expect } = require("chai");
const { time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployConsortium, runHappyPath, createdId, docHash } = require("../lib/consortium");

describe("Audit fixes: the 4 threats are blocked", function () {
  it("T1 (S1): the same lot cannot be pooled twice", async function () {
    const ctx = await deployConsortium();
    const b = await runHappyPath(ctx);
    const { reg, s1, farmerA, centre } = ctx;
    const lot = await createdId(reg, s1.connect(farmerA).deliverMilkLot(100, centre.address, b.herdA, []));
    await s1.connect(centre).recordQualityTest(lot, true, docHash("ok"));
    await expect(s1.connect(centre).poolIntoTank([lot, lot, lot])).to.be.revertedWithCustomError(s1, "InvalidInput");
  });

  it("T2 (Registry): the admin cannot give itself an operational role", async function () {
    const { reg, admin } = await deployConsortium();
    await expect(reg.connect(admin).grantRole(await reg.FARMER_ROLE(), admin.address))
      .to.be.revertedWithCustomError(reg, "InvalidInput");
  });

  it("T3 (S2): an expired product cannot be accepted", async function () {
    const ctx = await deployConsortium();
    const b = await runHappyPath(ctx);
    const { s2, retailer, processor } = ctx;
    await s2.connect(retailer).initiateHandover(b.yogurt, processor.address);
    await time.increase(31 * 24 * 3600);
    await expect(s2.connect(processor).acceptHandover(b.yogurt)).to.be.revertedWithCustomError(s2, "BatchExpired");
  });

  it("T4 (S2): a receiver cannot quarantine a batch it does not hold", async function () {
    const ctx = await deployConsortium();
    const b = await runHappyPath(ctx);
    const { s2, retailer, processor } = ctx;
    await s2.connect(retailer).initiateHandover(b.butter, processor.address);
    await expect(s2.connect(processor).reportTemperatureBreach(b.butter, 99, docHash("false report")))
      .to.be.revertedWithCustomError(s2, "NotCustodian");
  });
});
