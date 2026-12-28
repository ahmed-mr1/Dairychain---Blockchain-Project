const { expect } = require("chai");
const { deployConsortium, runHappyPath, createdId, createdHerd, docHash, Status } = require("../lib/consortium");
const st = async (reg, id) => Status[Number((await reg.getBatch(id)).status)];
describe("Probe Claude findings", function () {
  it("H-1 new herd id bypasses infection", async function () {
    const c = await deployConsortium(); const b = await runHappyPath(c);
    await c.s4.connect(c.vet).recordDiseaseTest(b.herdA, true, docHash("brucellosis"));
    await expect(c.s1.connect(c.farmerA).deliverMilkLot(100, c.centre.address, b.herdA, [])).to.be.reverted;
    const h2 = await createdHerd(c.s4, c.s4.connect(c.farmerA).registerHerd(40, "Holstein cows"));
    const lot = await createdId(c.reg, c.s1.connect(c.farmerA).deliverMilkLot(100, c.centre.address, h2, []));
    console.log("      H-1 delivered as new herd, lot", lot);
  });
  it("H-2 infection after delivery not rechecked", async function () {
    const c = await deployConsortium(); const b = await runHappyPath(c);
    const lot = await createdId(c.reg, c.s1.connect(c.farmerA).deliverMilkLot(100, c.centre.address, b.herdA, []));
    await c.s4.connect(c.vet).recordDiseaseTest(b.herdA, true, docHash("positive"));
    await c.s1.connect(c.centre).recordQualityTest(lot, true, docHash("ok"));
    const tank = await createdId(c.reg, c.s1.connect(c.centre).poolIntoTank([lot]));
    console.log("      H-2 infected lot pooled into tank", tank, await st(c.reg, tank));
  });
  it("M-1 absurd quantity accepted", async function () {
    const c = await deployConsortium(); const b = await runHappyPath(c);
    const lot = await createdId(c.reg, c.s1.connect(c.farmerA).deliverMilkLot(1000000, c.centre.address, b.herdA, []));
    console.log("      M-1 40 cows declared", (await c.reg.getBatch(lot)).quantity.toString(), "L");
  });
  it("M-5 certificate cannot be cleared", async function () {
    const c = await deployConsortium();
    await expect(c.s1.connect(c.inspector).certifyFarm(c.farmerA.address, "0x" + "00".repeat(32))).to.be.reverted;
  });
  it("L-4 self delivery", async function () {
    const c = await deployConsortium(); const b = await runHappyPath(c);
    const roleC = await c.reg.CENTRE_ROLE();
    await c.reg.connect(c.admin).grantRole(roleC, c.farmerA.address);
    const lot = await createdId(c.reg, c.s1.connect(c.farmerA).deliverMilkLot(100, c.farmerA.address, b.herdA, []));
    await c.s1.connect(c.farmerA).recordQualityTest(lot, true, docHash("own test"));
    console.log("      L-4 self-delivered and self-tested", await st(c.reg, lot));
  });
});
