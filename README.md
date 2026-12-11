# DairyChain V0.0

**A consortium blockchain for traceability in a multi-stakeholder dairy supply chain**
(milk → yogurt, cheese, butter).


---

## 1. The problem

In many dairy sectors, milk passes through **independent companies**: many small farms, a collection centre that tests and pools the milk, a refrigerated transporter, a processor, and retailers, all under a food-safety inspector. These companies do not fully trust each other:

| Situation | Trust problem |
|---|---|
| Farmers are paid by milk quality | The farmer and the buyer dispute test results after the fact |
| Milk from many farms is pooled in one tank | When a tank is contaminated, whose milk was it? |
| Milk must stay cold (≤ 4 °C) | When warm milk arrives, was it the farm, the centre or the truck? |
| A contamination is detected | Without lineage, the whole day's production has to be recalled |

If one company runs the database, the others have to trust that company not to edit records that hurt it (a test result, a temperature breach, a recall).

## 2. The solution

DairyChain is a **shared ledger** where every company signs its own records. **Three smart contracts** (the shared rulebook) check every action, and a **registry** holds the shared records:

| Contract | Role |
|---|---|
| `DairyRegistry` | Shared ledger: assets (batches), roles, history, lineage. Writable only by S1–S3 (locked at deployment). |
| `MilkCollection` (S1) | Farm certification, milk delivery, quality test, pooling into tanks |
| `ColdChain` (S2) | Two-signature custody handovers, temperature breaches |
| `ProductionRecall` (S3) | Production of yogurt/cheese/butter batches, recalls |

How they interact: S1 creates milk lots and tanks in the registry; S2 moves custody of those batches; S3 checks in the registry that the processor holds the tank before producing, and its recall follows the lineage links created by S1 and S3.


- Each participant has a **role** (farmer, centre, transporter, processor, retailer, inspector).
- Every physical unit is a **batch**: a farm `MILK_LOT`, a pooled `TANK`, or a `PRODUCT` batch.
- Batches are **linked** (parents/children), so the contract can trace a product **back** to its farms and a farm lot **forward** to every product.
- Records are **append-only**: test results, temperature breaches and recalls can never be edited.

```
 Farm A lot ─┐
             ├─► Tank 1 ─┬─► Yogurt batch
 Farm B lot ─┘           └─► Cheese batch
 Farm C lot ───► Tank 2 ────► Butter batch

 Recall(Farm B) ⇒ Farm B lot, Tank 1, Yogurt, Cheese are recalled. Butter stays on sale.
```

### Rules enforced by the contract

1. Only farms holding an inspector-registered health certificate can deliver milk.
2. The farmer declares the delivery; **only the collection centre** records the test result, **once**.
3. Rejected milk cannot be pooled.
4. Custody changes need **two signatures**: the holder initiates, the receiver accepts.
5. A temperature-breach report **quarantines** the batch permanently.
6. A processor cannot use more milk than the tank contains (anti-dilution).
7. A recall by the inspector automatically flags **all downstream batches**.
8. Recalled, quarantined or expired batches cannot be transferred.

## 3. Repository structure

```
contracts/DairyRegistry.sol   Shared ledger: batches, roles (OpenZeppelin AccessControl), history, lineage
contracts/DairyModule.sol     Common base of S1-S3 (registry link, role check, error names)
contracts/MilkCollection.sol  S1: certifyFarm, deliverMilkLot, recordQualityTest, poolIntoTank
contracts/ColdChain.sol       S2: initiateHandover, acceptHandover, reportTemperatureBreach
contracts/ProductionRecall.sol S3: produceProductBatch, triggerRecall
lib/consortium.js             Deploys the contract, assigns roles, runs the reference scenario
lib/centralDb.js              Baseline: the same system as a centralized database (for KPI 7)
test/DairyChain.test.js       23 tests: architecture, traceability, business rules, recall, 8 attack cases
test/Audit.test.js            4 tests reproducing the threats found by the audit
scripts/demo.js               Narrated end-to-end demo (for the presentation)
scripts/kpi.js                KPI evaluation -> results/kpi-results.md + .json
results/kpi-results.md        Latest KPI results
hardhat.config.js             Hardhat configuration
```

## 4. How to run

Requirements: **Node.js 18 or newer** (tested with Node 22) and npm.

```bash
npm install          # install Hardhat, OpenZeppelin, etc.
npm run compile      # compile the smart contract
npm test             # run the 27 tests (23 + 4 audit)
npm run demo         # run the narrated demo
npm run kpi          # measure the KPIs (writes results/)
```

Everything runs on Hardhat's built-in **local blockchain**: no wallet, no real money, no internet blockchain.

**Alternative: Remix.** Open remix.ethereum.org and create the 5 files of `contracts/` (Remix resolves the `@openzeppelin/contracts` import automatically). Compile with 0.8.24, then in **Remix VM**: deploy `DairyRegistry` (admin = Account 1), deploy `MilkCollection`, `ColdChain` and `ProductionRecall` with the registry address, call `registerModules(S1, S2, S3)` on the registry, grant roles with `grantRole`, and call the functions by hand. The automated tests and KPIs need Hardhat.


## 5. Results (V0.0)

Full table: [`results/kpi-results.md`](results/kpi-results.md).

| KPI | Result |
|---|---|
| Rule enforcement | 13/13 malicious or invalid transactions rejected |
| Recall precision | 3/15, 4/40, 5/100 products recalled instead of all (**80–95 % unnecessary recalls avoided**) |
| Provenance query time | ≈ 1 ms, stable from 40 to 240 batches (local node) |
| Traceability completeness | 100 % of required lifecycle events present |
| Cost | 148k–695k gas per business action (each action calls a module and the registry) |
| Local throughput | ≈ 440 tx/s (single local node, **not** representative of a real network) |
| Insider tampering | Centralized DB admin: 4/4 edits succeed, 0 detected. DairyChain admin: 0/4 succeed, abuse logged publicly |

## 6. Design choices and limitations

- **Network type:** a *federated* (consortium, permissioned) blockchain, since only known, approved companies may write.
- **Prototype:** written in **Solidity** and run on a **local Ethereum test chain with 10 accounts**; Hardhat automates the tests and measurements. Roles enforced by the contract stand in for membership certificates.
- **Production target:** **Hyperledger Fabric** (permissioned, endorsement policies, private channels), with consensus by Endorse → Order → Validate. The contract logic would be ported to a Fabric chaincode.
- **Governance:** in V0.0 one admin account admits members; in production, new members should be admitted jointly by the existing members.
- **Confidential data stays off-chain:** lab reports, certificates and evidence are stored as **hashes** only. Prices are not on-chain.
- **What blockchain cannot guarantee:** that the data entered is *true* (a faulty sensor, a dishonest lab entry). It guarantees **who** recorded **what** and **when**, and that nobody can change it afterwards.
- **Audit:** S1 and S2 were audited (report, section 10). `test/Audit.test.js` reproduces the 4 threats found in the deployed code; the fixes are given in the report.
- **Out of scope in V0.0:** cow-level health tracking, feed production, IoT sensor integration, consumer app, user interface.


## License

MIT
