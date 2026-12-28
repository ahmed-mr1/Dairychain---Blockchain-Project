const { expect } = require("chai");
const { ethers } = require("hardhat");
const { deployConsortium, runHappyPath, createdId, docHash, Status } = require("../lib/consortium");
const st = async (reg, id) => Status[Number((await reg.getBatch(id)).status)];
const Z = ethers.ZeroHash;
const setup = async () => { const c = await deployConsortium(); const b = await runHappyPath(c); return { c, b }; };
describe("AI findings, part 2 (deployed version)", function () {
  it("M-2 (Claude): the farmer used a recalled feed lot and simply omits it", async function () {
    const { c, b } = await setup();
    await c.s3.connect(c.inspector).triggerRecall(b.feedA, docHash("r"));
    const lot = await createdId(c.reg, c.s1.connect(c.farmerA).deliverMilkLot(100, c.centre.address, b.herdA, []));
    expect((await c.reg.traceForward(b.feedA)).map(Number)).to.not.include(lot);
  });
  it("M-4 (Claude): the receiver cannot refuse or report a warm batch", async function () {
    const { c, b } = await setup();
    await c.s2.connect(c.retailer).initiateHandover(b.butter, c.transporter.address);
    await expect(c.s2.connect(c.transporter).reportTemperatureBreach(b.butter, 120, docHash("e"))).to.be.revertedWithCustomError(c.s2, "NotCustodian");
  });
  it("L-1 (Claude) / M3 (Gemini): a lot is pooled while its handover is pending", async function () {
    const { c, b } = await setup();
    const lot = await createdId(c.reg, c.s1.connect(c.farmerA).deliverMilkLot(100, c.centre.address, b.herdA, []));
    await c.s1.connect(c.centre).recordQualityTest(lot, true, docHash("ok"));
    await c.s2.connect(c.centre).initiateHandover(lot, c.transporter.address);
    await c.s1.connect(c.centre).poolIntoTank([lot]);
    await expect(c.s2.connect(c.transporter).acceptHandover(lot)).to.be.revertedWithCustomError(c.s2, "InvalidStatus");
  });
  it("L-2 (Claude) / S2-02 (ChatGPT): a removed member still accepts a handover", async function () {
    const { c, b } = await setup();
    await c.s2.connect(c.retailer).initiateHandover(b.butter, c.transporter.address);
    await c.reg.connect(c.admin).revokeRole(await c.reg.TRANSPORTER_ROLE(), c.transporter.address);
    await c.s2.connect(c.transporter).acceptHandover(b.butter);
    expect((await c.reg.getBatch(b.butter)).custodian).to.equal(c.transporter.address);
  });
  it("L-3 (Claude) / S2-03 (ChatGPT): quarantine with an empty evidence hash", async function () {
    const { c, b } = await setup();
    await c.s2.connect(c.retailer).reportTemperatureBreach(b.butter, 20, Z);
    expect(await st(c.reg, b.butter)).to.equal("Quarantined");
  });
  it("M4 (Gemini): gas of a delivery with many feed lots", async function () {
    const { c, b } = await setup();
    console.log("      1 feed lot:", (await c.s1.connect(c.farmerA).deliverMilkLot.estimateGas(100, c.centre.address, b.herdA, [b.feedA])).toString());
  });
});
