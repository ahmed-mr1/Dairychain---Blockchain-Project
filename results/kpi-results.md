# DairyChain - KPI results

_Measured on a local Hardhat network (single machine, instant block mining). Absolute times are NOT representative of a real multi-node consortium; ratios and enforcement results are._

## KPI 1 - Rule enforcement rate

**18/18 invalid or malicious transactions rejected (100.0%).**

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
| Admin gives itself the inspector role (Registry) | yes |
| Farmer delivers milk during an antibiotic withdrawal (S1) | yes |
| Farmer declares a recalled feed lot (S1) | yes |
| Farmer delivers milk from another farm's herd (S1) | yes |
| Farmer records a vet treatment (S4) | yes |
| Admin writes directly to the registry (Registry) | yes |

## KPI 2 - Recall precision (one contaminated farm lot)

| Chain size | Lots | Tanks | Products | Recalled with lineage | Recalled without lineage (whole day) | Unnecessary recalls avoided | Recall gas |
|---|---|---|---|---|---|---|---|
| small | 20 | 5 | 15 | 3 | 15 | 80.0% | 640518 |
| medium | 60 | 10 | 40 | 4 | 40 | 90.0% | 766792 |
| large | 120 | 20 | 100 | 5 | 100 | 95.0% | 890156 |

## KPI 3 - Provenance query time (average of 20 calls)

| Chain size | Batches on ledger | traceBack (ms) | traceForward (ms) | getHistory (ms) |
|---|---|---|---|---|
| small | 40 | 1.05 | 1.31 | 1.31 |
| medium | 110 | 1.25 | 1.12 | 1.74 |
| large | 240 | 1.79 | 1.13 | 0.73 |

## KPI 4 - Gas per transaction type (cost of using a blockchain)

| Function | Gas used |
|---|---|
| S5 produceFeedLot | 329,389 |
| S1 deliverMilkLot (1 feed lot) | 556,992 |
| S1 recordQualityTest | 192,073 |
| S1 poolIntoTank (2 lots) | 700,149 |
| S2 initiateHandover | 174,715 |
| S2 acceptHandover | 145,785 |
| S3 produceProductBatch | 514,359 |
| S3 triggerRecall (feed lot -> 5 batches) | 638,174 |
| S4 registerHerd | 135,353 |
| S4 recordTreatment | 168,820 |
| S4 recordDiseaseTest | 111,673 |
| S6 issueCertificate | 98,153 |
| S2 reportTemperatureBreach | 147,515 |
| (deployment of the 7 contracts, once) | 8,422,247 |

## KPI 5 - Traceability completeness

240/240 required lifecycle events present across the lineage of 15 products (**100.0%**).

## KPI 6 - Local throughput

200 sequential transactions in 605.58 ms -> **330.26 tx/s**, average 3.03 ms per transaction (local node, no network or consensus delay).

## KPI 7 - Insider tampering: centralized database vs blockchain

| System | Tampering attempts by most privileged insider | Succeeded | Detected by the other companies |
|---|---|---|---|
| Centralized DB (admin access) | 4 | 4 | 0 |
| DairyChain (consortium admin) | 4 | 0 | the admin could not even give itself a role (4/4 self-grants refused) |
