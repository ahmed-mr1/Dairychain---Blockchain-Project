# DairyChain

**A federated blockchain for traceability in the dairy supply chain**, from the feed eaten by the cows to the yogurt on the shelf.

## The problem

Milk passes through independent companies that do not fully trust each other: feed suppliers, farms, a collection centre, a transporter, a processor and retailers, supervised by a veterinarian, a food-safety inspector and a certification body.

| Situation | Problem |
|---|---|
| Farmers are paid by milk quality | Farmer and buyer dispute test results after the fact |
| Milk from many farms is pooled in one tank | When a tank is contaminated, whose milk was it? |
| Feed can carry toxins (e.g. aflatoxin) | Which farms, and which products, received contaminated feed? |
| Cows treated with antibiotics | Their milk must not be delivered before the withdrawal period ends |
| Milk must stay at or below 4 °C | When warm milk arrives, who broke the cold chain? |
| Halal / organic labels | Is every company in the chain really certified? |

If one company runs the database, the others must trust it not to edit records that hurt it.

## The solution

Every company signs its own records on a shared ledger, and smart contracts enforce the rules.

| Contract | Role |
|---|---|
| `DairyRegistry` | Shared ledger: batches (feed lots, milk lots, tanks, products), roles, history, lineage. Written only by S1, S2, S3 and S5. |
| `MilkCollection` (S1) | Farm certification, milk delivery (herd + feed lots used), quality test, pooling into tanks |
| `ColdChain` (S2) | Two-signature handovers of every batch, temperature breaches |
| `ProductionRecall` (S3) | Production of yogurt / cheese / butter, recall of a batch and everything made from it, recall of an infected herd's milk |
| `FarmHealth` (S4) | Herd registry, vet treatments with withdrawal periods, disease tests |
| `FeedSupply` (S5) | Feed lots registered by the feed supplier, with the hash of their lab analysis |
| `Certification` (S6) | Halal / organic certificates; checks the whole chain of a product |

```
 Feed F1 → Farm A (herd 1) → milk lot A ─┐
 Feed F2 → Farm B (herd 2) → milk lot B ─┴─► Tank 1 ─┬─► Yogurt
                                                      └─► Cheese
 Feed F3 → Farm C (herd 3) → milk lot C ───► Tank 2 ───► Butter

 Recall(feed F2) ⇒ F2, milk lot B, Tank 1, Yogurt, Cheese recalled. Butter stays on sale.
```

### Rules enforced by the contracts

1. Only certified farms can register herds and deliver milk.
2. Milk is refused while the herd is under an antibiotic withdrawal period, or after a positive disease test.
3. A farm can only declare feed lots it actually received, and never a recalled one.
4. Only the collection centre records the quality test, once; rejected milk cannot be pooled.
5. Every change of custody needs two signatures (holder, then receiver).
6. A temperature breach quarantines the batch permanently.
7. A processor cannot use more milk than the tank contains.
8. A recall marks every batch made from the recalled one.
9. A product is halal or organic only if every farm, feed supplier and processor in its chain is certified.
10. The admin admits members but cannot take an operational role, and nobody can write to the registry directly.

## Repository

```
contracts/        DairyRegistry + S1 to S6 (Solidity 0.8.24, OpenZeppelin AccessControl)
lib/              consortium.js: deployment, roles and reference scenario; centralDb.js: KPI 7 baseline
test/             42 tests: core rules and attacks, new features, audit fixes
scripts/          demo.js (terminal demo), kpi.js (evaluation), web-server.js (website)
web/              demo dashboard (index.html) and consumer page (verify.html)
results/          latest KPI results
audit/            the audited first version and the AI audit prompt
```

## How to run

Requirements: Node.js 18 or newer.

```bash
npm install
npm test          # 42 tests
npm run demo      # narrated demo in the terminal
npm run kpi       # KPI evaluation -> results/kpi-results.md
npm run web       # demo website
```

`npm run web` starts a local blockchain, deploys the contracts, loads the reference scenario and opens:

- **Dashboard** at http://localhost:8080 – choose a company in "Acting as" and act as it (deliver milk, test, transport, treat a herd, recall…). The ledger, herds and history update live. "+1 day" / "+5 days" move the chain's clock; "Reset demo" starts again.
- **Consumer page** – open a product in the ledger and scan its QR code with a phone on the same Wi-Fi (or open `verify.html?batch=9`). It shows whether the product is safe, its labels, its farms, the feed the cows ate and its full journey.

The website uses Hardhat's public test accounts, for local demonstration only.

## Results

| KPI | Result |
|---|---|
| Rule enforcement | 18/18 malicious or invalid transactions rejected |
| Recall precision | 80–95 % of unnecessary recalls avoided |
| Provenance query time | about 1–2 ms, stable from 40 to 240 batches (local node) |
| Traceability completeness | 100 % of required events present |
| Insider tampering | central database admin: 4/4 edits succeed unnoticed; DairyChain admin: 0/4 |

## License

MIT
