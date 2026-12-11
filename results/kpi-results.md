# DairyChain V0.0 - KPI results

_Measured on a local Hardhat network (single machine, instant block mining). Absolute times are NOT representative of a real multi-node consortium; ratios and enforcement results are._

## KPI 1 - Rule enforcement rate

**13/13 invalid or malicious transactions rejected (100.0%).**

| Attempt | Rejected |
|---|---|
| Centre rewrites a recorded test result (S1) | yes |
| Retailer transfers a recalled batch (S2) | yes |
| Outsider injects a milk delivery (S1) | yes |
| Outsider records a quality test (S1) | yes |
| Farmer records own quality test (S1) | yes |
| Transporter takes custody without handover (S2) | yes |
| Processor moves a batch it does not hold (S2) | yes |
| Processor triggers a recall (S3) | yes |
| Retailer hands over to a non-member (S2) | yes |
| Centre pools an already-consumed lot again (S1) | yes |
| Processor produces from a consumed tank (S3) | yes |
| Admin (no operational role) delivers milk (S1) | yes |
| Admin writes directly to the registry (Registry) | yes |

## KPI 2 - Recall precision (one contaminated farm lot)

| Chain size | Lots | Tanks | Products | Recalled with lineage | Recalled without lineage (whole day) | Unnecessary recalls avoided | Recall gas |
|---|---|---|---|---|---|---|---|
| small | 20 | 5 | 15 | 3 | 15 | 80.0% | 646456 |
| medium | 60 | 10 | 40 | 4 | 40 | 90.0% | 773124 |
| large | 120 | 20 | 100 | 5 | 100 | 95.0% | 896882 |

## KPI 3 - Provenance query time (average of 20 calls)

| Chain size | Batches on ledger | traceBack (ms) | traceForward (ms) | getHistory (ms) |
|---|---|---|---|---|
| small | 40 | 0.91 | 0.88 | 0.72 |
| medium | 110 | 0.91 | 0.91 | 1.28 |
| large | 240 | 1.02 | 0.87 | 0.98 |

## KPI 4 - Gas per transaction type (cost of using a blockchain)

| Function | Gas used |
|---|---|
| S1 deliverMilkLot | 318,855 |
| S1 recordQualityTest | 189,670 |
| S1 poolIntoTank (2 lots) | 695,025 |
| S2 initiateHandover | 173,201 |
| S2 acceptHandover | 147,925 |
| S3 produceProductBatch | 519,669 |
| S3 triggerRecall (4 batches) | 400,045 |
| S2 reportTemperatureBreach | 149,798 |
| (deployment of the 4 contracts, once) | 5,573,285 |

## KPI 5 - Traceability completeness

240/240 required lifecycle events present across the lineage of 15 products (**100.0%**).

## KPI 6 - Local throughput

200 sequential transactions in 452.89 ms -> **441.61 tx/s**, average 2.26 ms per transaction (local node, no network or consensus delay).

## KPI 7 - Insider tampering: centralized database vs blockchain

| System | Tampering attempts by most privileged insider | Succeeded | Detected by the other companies |
|---|---|---|---|
| Centralized DB (admin access) | 4 | 4 | 0 |
| DairyChain (consortium admin, self-granted roles) | 4 | 0 | role abuse logged on-chain: 5 RoleGranted events visible to all members |
