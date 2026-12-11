// Audit: reproduces the 4 threats found in S1 MilkCollection and S2 ColdChain.
// Each test PASSES when the threat is present in the deployed code (see report, section 10).
const { expect } = require("chai");
const { time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployConsortium, runHappyPath, createdId, docHash, Status } = require("../lib/consortium");

describe("Audit: threats present in the deployed contracts", function () {
  it("T1 (S1): one 100 L lot pooled 3 times gives a 300 L tank", async function () {
    const { reg, s1, farmerA, centre } = await deployConsortium();
    const lot = await createdId(reg, s1.connect(farmerA).deliverMilkLot(100, centre.address));
    await s1.connect(centre).recordQualityTest(lot, true, docHash("ok"));
    const tank = await createdId(reg, s1.connect(centre).poolIntoTank([lot, lot, lot]));
    expect((await reg.getBatch(tank)).quantity).to.equal(300n);
  });

  it("T2 (S1 + Registry): the admin certifies itself and delivers fake milk", async function () {
    const { reg, s1, admin, centre } = await deployConsortium();
    await reg.connect(admin).grantRole(await reg.FARMER_ROLE(), admin.address);
    await reg.connect(admin).grantRole(await reg.INSPECTOR_ROLE(), admin.address);
    await s1.connect(admin).certifyFarm(admin.address, docHash("fake certificate"));
    const lot = await createdId(reg, s1.connect(admin).deliverMilkLot(1000, centre.address));
    expect((await reg.getBatch(lot)).quantity).to.equal(1000n);
  });

  it("T3 (S2): an expired product is accepted", async function () {
    const ctx = await deployConsortium();
    const b = await runHappyPath(ctx);
    const { reg, s2, retailer, processor } = ctx;
    await s2.connect(retailer).initiateHandover(b.yogurt, processor.address);
    await time.increase(31 * 24 * 3600);
    await s2.connect(processor).acceptHandover(b.yogurt);
    expect((await reg.getBatch(b.yogurt)).custodian).to.equal(processor.address);
  });

  it("T4 (S2): the receiver quarantines a batch it never received", async function () {
    const ctx = await deployConsortium();
    const b = await runHappyPath(ctx);
    const { reg, s2, retailer, processor } = ctx;
    await s2.connect(retailer).initiateHandover(b.butter, processor.address);
    await s2.connect(processor).reportTemperatureBreach(b.butter, 99, docHash("false report"));
    const butter = await reg.getBatch(b.butter);
    expect(Status[Number(butter.status)]).to.equal("Quarantined");
    expect(butter.custodian).to.equal(retailer.address);
  });
});
