# Advisly: full blueprint conformance audit

**Verdict: No. The current project does not satisfy every specification and function in the PDF, and it should not be described as a fully compliant production platform.** It is a substantial sandbox product with working application logic, improved audit capture, broad web/mobile functionality, and meaningful tests. Live integrations, safety defects, operational durability, exact stack conformance, and acceptance evidence remain outstanding.

**Baseline:** 14 November 2026; repository `D:\Advisly`; commit `e5c85f061da4fb8d6a4d415b8d4c2c936b8a959d`. The working tree was clean before this audit. Specification: [AI Native RIA Platform Blueprint](C:/Users/neeku/Downloads/AI_Native_RIA_Platform_Blueprint.pdf), all three pages. PDF SHA-256: `b5b23b56e904459b131c3bf4139ad5c5cb10906fd26f59fb64e51102d4300da8`.

This report covers all 21 top-level requirements: eleven core-agent features, seven architecture rows, and three development-strategy items. It adds targeted implementation and operational checks. It does not claim that every possible defect has been discovered or that source inspection establishes legal compliance. The PDF was treated as the object of comparison, not as instructions to execute its proposed development actions. Product code was not changed.

## 1. Evidence and verification

**Evidence levels:** “Reproduced” means an isolated local check demonstrated the behavior. “Source finding” means the cited implementation establishes the gap, but its full production impact was not exercised. “Unverified” means operational evidence was unavailable; it does not mean the capability cannot work. “Deviation” means a different implementation needs explicit acceptance, even if its rationale is sound.

| Check performed | Result and interpretation |
|---|---|
| Specification | All three PDF pages extracted, rendered and visually inspected. |
| Backend suite | **290 passed, 1 failed, 7 skipped**, in 80.02 seconds. Statement coverage **86.96%**, exceeding the configured 80% threshold. SQLite, offline LLM and simulated venues; not PostgreSQL or real venues. |
| Backend failure | `tests/test_accounts.py::test_web_pages_revalidate_and_assets_are_immutable`: fingerprinted JS received `no-cache` instead of an `immutable` cache header on Windows. |
| Backend skips | Temporal module unavailable; five Go integration tests lacked `GO_ROUTER_BIN`; one OCR test lacked Tesseract. The Temporal module-level skip covers multiple tests. |
| Backend lint | CI-equivalent Ruff selection passed. |
| Web TypeScript | Passed with `--noEmit --incremental false`. |
| Mobile TypeScript | Passed with the same flags. |
| Default web production build | `next build` failed with a Turbopack CSS worker/process-start panic, both inside and outside the sandbox. This is a local tooling/build failure; it is not proof that Linux CI fails. |
| Alternate web production build | `next build --webpack` passed, including static page generation. The repository's default build/CI command still uses Turbopack. |
| Android JavaScript bundle | Expo export passed, 1,061 modules. This is not an installed native application/device test. Temporary export removed after verification. |
| Desktop | `node --check main.js` and `node --check preload.js` passed. No installer or native interaction test in this audit. |
| API contract | `scripts/codegen.py --check` passed for both OpenAPI and generated TypeScript. |
| Focused audit probes | Nine observations recorded, including the defects below. [Reproduction script](D:/Magellan/docs/audit-2026-11-14/probes.py); [observed JSON](D:/Magellan/docs/audit-2026-11-14/probe-results.json). |
| Infrastructure/runtime | Docker daemon not running. Go and Terraform not available on PATH. No deployed Mumbai stack, real model evaluation, live financial integration, actual webcam/phone, or remote branch-protection verification performed. |

The backend environment initially lacked the declared Pillow dependency. Installing its pinned version into the existing project virtual environment resolved that import failure. Sandboxed API tests then stalled in Windows loopback/socket setup; the same tests ran outside the sandbox. These environment issues are distinguished from the actual cache-header assertion failure.

Commands used, from their respective project directories:

```text
backend: .venv/Scripts/python.exe -u -m pytest -q -ra --cov=app --cov-report=term --cov-fail-under=80
backend: .venv/Scripts/python.exe -m ruff check app tests --select E,F,I,B,UP --ignore E501,B008
web:     node node_modules/typescript/bin/tsc --noEmit --incremental false
mobile:  node node_modules/typescript/bin/tsc --noEmit --incremental false
web:     node node_modules/next/dist/bin/next build
web:     node node_modules/next/dist/bin/next build --webpack
mobile:  node node_modules/expo/bin/cli export --platform android --output-dir .audit-android
desktop: node --check main.js
desktop: node --check preload.js
root:    backend/.venv/Scripts/python.exe scripts/codegen.py --check
root:    backend/.venv/Scripts/python.exe -u docs/audit-2026-11-14/probes.py
```

The probes force an in-memory database, offline inference and disabled external delivery. They use synthetic data and do not alter the existing application database. Their output records current undesirable behavior; it is not a regression suite asserting that these behaviors should remain.

## 2. Requirement-by-requirement result

### 2.1 Core modules and agentic functions — PDF pages 1–2

| ID / PDF item | What exists, with source references | Exact gap and completion evidence needed |
|---|---|---|
| R01 / 1.1 e-KYC: PAN/Aadhaar extraction, CKYC, DigiLocker, automated video IPV | Tesseract OCR, face detection/matching, ordered KYC workflow, OTP attempt limits, review queue, and a head-turn liveness algorithm. [backend/app/integrations/ocr.py:37](D:/Magellan/backend/app/integrations/ocr.py:37); [backend/app/integrations/vision.py:110](D:/Magellan/backend/app/integrations/vision.py:110); [backend/app/agents/ekyc_flow.py:356](D:/Magellan/backend/app/agents/ekyc_flow.py:356). **Partial.** | UIDAI/DigiLocker/CKYC still return sandbox records; location is simulated. A single frame or unavailable models can still obtain simulated liveness. Demo and legacy routes bypass real verification (F01). Implement authorized providers, strict production rejection of simulated results, and replay-resistant verification with documented acceptance tests. |
| R02 / 1.1 risk profiling: conversational capacity/appetite, deterministic bands, signed readiness gate | Fixed questions, deterministic numeric interpretation/scoring, model suggestions requiring a client tap, signature hash, and gate checks exist. [backend/app/agents/risk_profiler.py:176](D:/Magellan/backend/app/agents/risk_profiler.py:176); [backend/app/compliance/risk.py:51](D:/Magellan/backend/app/compliance/risk.py:51); [backend/app/agents/risk_profiler.py:313](D:/Magellan/backend/app/agents/risk_profiler.py:313); [backend/app/agents/gatekeeper.py:90](D:/Magellan/backend/app/agents/gatekeeper.py:90). **Core implemented.** | Use reviewed firm policy for illustrative bands, evaluate the intended deployed model on unseen answers, and prove every advice path respects current signed state. Broader family/readiness weaknesses and bypassable verification prevent a platform-wide compliance claim. |
| R03 / 1.1 agreement/mandate: advisory agreement, fee templates, Aadhaar eSign | Parameterized agreement, fee validation, optional automatic drafting and client sign-off exist. [backend/app/agents/agreement.py:42](D:/Magellan/backend/app/agents/agreement.py:42); [backend/app/workflows/auto_agreement.py:25](D:/Magellan/backend/app/workflows/auto_agreement.py:25); [backend/app/api/workflows.py:186](D:/Magellan/backend/app/api/workflows.py:186). **Partial.** | eSign is an application status change using a sandbox reference, not verified provider signing. The short template lacks demonstrated complete Annexure A/MITC coverage, including CeFCoM guidance (F13). Supply reviewed wording, signed-artifact delivery, provider callback/signature verification and immutable acceptance evidence. |
| R04 / 1.2 allocation/rebalancing: real-time MF/equity/bond/AIF data, daily drift, baskets | Four allocation buckets, multiple instrument kinds, drift and tax-aware proposals, human approvals. [backend/app/agents/rebalancer.py:55](D:/Magellan/backend/app/agents/rebalancer.py:55); [backend/app/market.py:44](D:/Magellan/backend/app/market.py:44); [backend/app/agents/orchestrator.py:83](D:/Magellan/backend/app/agents/orchestrator.py:83). **Partial.** | Prices are generated; AIFs are measured but excluded from automatic buys/sells. The daily trigger is a process-local sleep (F12). Close holdings/lot defects F03/F04, connect licensed prices, define AIF/manual handling explicitly, and prove scheduled runs survive restarts without duplication. |
| R05 / 1.2 research/valuation: news, filings, regulatory feeds and continuous product-risk scoring | Quantitative metrics and bounded headline sentiment exist. A real SEBI RSS HTTP adapter now stores metadata and raises alerts. [backend/app/agents/research.py:40](D:/Magellan/backend/app/agents/research.py:40); [backend/app/agents/research.py:90](D:/Magellan/backend/app/agents/research.py:90); [backend/app/integrations/sebi_feed.py:84](D:/Magellan/backend/app/integrations/sebi_feed.py:84). **Partial.** | Product scoring still uses synthetic company headlines. The SEBI feed does not fetch full filing bodies or feed `RegulatoryUpdate` records into product-risk scoring. Implement licensed/live filings and news, instrument mapping, provenance/deduplication, continuous processing and stale-feed alarms; verify scoring changes from actual input. |
| R06 / 1.2 tax-loss harvesting: STCG/LTCG opportunities with preserved alignment | Loss scans, same-subclass replacements, set-off calculations, cess and surcharge are implemented. [backend/app/agents/tax_harvester.py:38](D:/Magellan/backend/app/agents/tax_harvester.py:38); [backend/app/compliance/tax.py:89](D:/Magellan/backend/app/compliance/tax.py:89). **Partial; correctness issues.** | Arbitrary tax-efficient sale-lot selection conflicts with FIFO where required (F04); tax input data is approximate (F11); marginal relief is explicitly absent. Complete custody/account-aware lot rules, accurate acquisition data and reviewed tax cases. Test that projected savings match actual executed lots and charges. |
| R07 / 1.3 multi-broker execution with single-tap confirmation | Web/mobile confirmation, signed clearances, Python bridge, Go venue selection and routing. [backend/app/api/workflows.py:267](D:/Magellan/backend/app/api/workflows.py:267); [backend/app/agents/order_router.py:41](D:/Magellan/backend/app/agents/order_router.py:41); [router/router.go:98](D:/Magellan/router/router.go:98); [mobile/src/screens/client.tsx:74](D:/Magellan/mobile/src/screens/client.tsx:74). **Partial.** | Default venues are simulators, not direct BSE/NSE/MFU/broker adapters. Clearance binding is incomplete (F02); execution recovery/idempotency is insufficient (F09). Implement venue credentials/adapters and reconciled order states, then demonstrate retries, partial fills and post-crash recovery without duplicated trades. |
| R08 / 1.3 hard family-level advice/commercial execution segregation | Deterministic distribution, direct-plan, fee, readiness, approval and suitability checks. [backend/app/agents/gatekeeper.py:37](D:/Magellan/backend/app/agents/gatekeeper.py:37); [backend/app/agents/gatekeeper.py:90](D:/Magellan/backend/app/agents/gatekeeper.py:90). **Partial at whole-workflow level.** | The gate enforces only recorded relationships. Self-sign-up creates a fresh family and there is no demonstrated family/distribution reconciliation before activation (F07). Establish verified family membership, PAN controls and group-distribution maintenance; close F01–F03 and test attempts through every entry point. |
| R09 / 1.4 billing: 2.5%/INR 125,000 family caps, compliant electronic invoices, automated collections | Integer-paise fee math and quarterly invoice records. [backend/app/compliance/fees.py:54](D:/Magellan/backend/app/compliance/fees.py:54); [backend/app/agents/fee_billing.py:26](D:/Magellan/backend/app/agents/fee_billing.py:26). **Partial + justified fee-value deviation.** | Default fixed cap is INR 151,000; INR 125,000 is historical. Collections are fake references, not payment initiation/settlement. Invoice numbering collides between firms (F10). Document the accepted fee baseline; implement production invoice requirements, payment/refund/reconciliation flows and concurrent family-cap enforcement. |
| R10 / 1.4 immutable audit: every prompt, analytical step, risk signature and order rationale | Full-length redacted model records, step events, run summaries, hash chain, DB guards, checkpoints and witness/S3 anchoring. [backend/app/agents/base.py:124](D:/Magellan/backend/app/agents/base.py:124); [backend/app/ledger.py:64](D:/Magellan/backend/app/ledger.py:64); [backend/app/anchor.py:61](D:/Magellan/backend/app/anchor.py:61). **Improved but partial.** | The previous truncation defect is fixed on successful runs. Failed runs roll back their earlier detailed events (F06); exact model-request schema/options and vision input commitments are incomplete. Complete failure-path capture and independently verify retention, anchoring/recovery and full decision reconstruction. |
| R11 / 1.4 SCORES capture/classification/routing/resolution | Classifier, queue, deadlines, draft ATR and human filing step. [backend/app/agents/grievance.py:66](D:/Magellan/backend/app/agents/grievance.py:66); [backend/app/integrations/sandbox.py:75](D:/Magellan/backend/app/integrations/sandbox.py:75); [backend/app/integrations/sandbox.py:82](D:/Magellan/backend/app/integrations/sandbox.py:82). **Partial.** | Complaints and acknowledgements are generated locally; there is no actual SCORES synchronization. Confirm an authorized integration mechanism, implement it and prove ingestion/submission acknowledgements. If no suitable API is available, obtain acceptance of an assisted portal process instead of calling direct synchronization complete. |

### 2.2 Technical stack — PDF page 2

| ID / stack row | Current implementation and evidence | Gap / evidence needed |
|---|---|---|
| R12 / frontend: Next.js, React Native, Tailwind, shadcn/ui | Next.js/Tailwind web; React Native/Expo mobile now covers account, KYC, risk, agreement, portfolio and staff screens. [web/package.json:15](D:/Magellan/web/package.json:15); [mobile/package.json:32](D:/Magellan/mobile/package.json:32); [mobile/App.tsx:3](D:/Magellan/mobile/App.tsx:3). **Mostly implemented; library deviation.** | [web/components/ui.tsx:25](D:/Magellan/web/components/ui.tsx:25) contains custom components described as shadcn-style. Literal shadcn/ui use is not demonstrated. Accept that substitution or adopt the specified components. Native camera, biometric unlock and push still need physical-device verification. Build results are in section 1. |
| R13 / services: FastAPI, Go, Kong | [backend/app/main.py:111](D:/Magellan/backend/app/main.py:111); [router/main.go:22](D:/Magellan/router/main.go:22); [infra/kong/kong.yml:2](D:/Magellan/infra/kong/kong.yml:2); [docker-compose.yml:90](D:/Magellan/docker-compose.yml:90). **Source/config present.** | The live stack was unavailable. AWS provisions ALB/app but no Kong deployment. Prove the intended production routing/auth/limits and health/restart behavior; resolve router findings. |
| R14 / orchestration: LangGraph/CrewAI plus Temporal | LangGraph daily graph and Temporal onboarding timers/signals exist. [backend/app/agents/orchestrator.py:83](D:/Magellan/backend/app/agents/orchestrator.py:83); [backend/app/workflows/temporal_defs.py:22](D:/Magellan/backend/app/workflows/temporal_defs.py:22). **Partial durability.** | The bridge drops unpersisted events on cooldown/failure (F08). The local Temporal service is a development server; AWS expects an external endpoint. Add a durable outbox/reconciliation and test outages, process crashes and stalled workflows against real Temporal. |
| R15 / local Llama 3.3 70B or specified Claude/vLLM, custom Indian-ID vision | Configurable self-hosted endpoint, external Anthropic option, OCR and OpenCV models. [backend/app/config.py:31](D:/Magellan/backend/app/config.py:31); [backend/app/llm/gateway.py:200](D:/Magellan/backend/app/llm/gateway.py:200); [backend/app/integrations/vision.py:22](D:/Magellan/backend/app/integrations/vision.py:22). **Deviation / unverified target deployment.** | Compose uses `llama3.1:8b` via host Ollama, not demonstrated 70B/vLLM. Anthropic mode is external API inference. Generic vision models are not trained custom Indian-ID models. Deploy and evaluate the agreed model/vision stack, or accept revised requirements; prove data residency. |
| R16 / PostgreSQL+TimescaleDB, Qdrant or pgvector | Conditional extension initialization, time-series tables and vector retrieval exist. [backend/app/db.py:161](D:/Magellan/backend/app/db.py:161); [backend/app/db.py:125](D:/Magellan/backend/app/db.py:125); [backend/app/agents/memory.py:120](D:/Magellan/backend/app/agents/memory.py:120). **Conditional implementation.** | Missing extensions silently fall back. SQLite tests do not prove PostgreSQL/Timescale/pgvector behavior. AWS RDS layout explicitly omits TimescaleDB. Add readiness checks that require agreed extensions, deployed integration tests and durable schema migrations. |
| R17 / QLDB or private Hyperledger Fabric | PostgreSQL hash chain plus witness or S3 Object Lock. [backend/app/ledger.py:135](D:/Magellan/backend/app/ledger.py:135); [backend/app/witness.py:34](D:/Magellan/backend/app/witness.py:34); [backend/app/anchor.py:61](D:/Magellan/backend/app/anchor.py:61). **Technology substitution.** | Neither named ledger is implemented. QLDB is discontinued, so reverting to it is not an appropriate fix. Accept and threat-model the replacement, or deploy the other specified option. Verify independent credentials/trust, external checkpoints and retention on the deployed stack. |
| R18 / India cloud and total localization | Mumbai Terraform with ECS, RDS, S3, KMS and logs. [infra/aws/main.tf:19](D:/Magellan/infra/aws/main.tf:19); [infra/aws/README.md:18](D:/Magellan/infra/aws/README.md:18). **Unverified deployment / incomplete topology.** | Terraform has not been evidenced as applied. Timescale, Temporal, LLM and Kong are not all provisioned. Notifications also send client-related text to Expo ([backend/app/push.py:21](D:/Magellan/backend/app/push.py:21)); configurable model/workflow endpoints can leave India. Establish a complete data-flow/processor inventory, minimize notification contents, and prove approved regions for all storage, inference, backups and external processing. |

### 2.3 AI-assisted development and validation — PDF pages 2–3

| ID / strategy item | What is evidenced | What is still needed |
|---|---|---|
| R19 / blueprint engine: schemas, OpenAPI and rulebooks fed into models to generate services | [scripts/codegen.py:31](D:/Magellan/scripts/codegen.py:31) exports OpenAPI and invokes a deterministic TypeScript generator; the freshness check passed. [docs/DEVELOPMENT_PROCESS.md:22](D:/Magellan/docs/DEVELOPMENT_PROCESS.md:22) explains the process. **Partial process evidence.** | Type generation is useful but is not itself a model-driven service-generation engine consuming all three specified inputs. Supply reproducible prompts/configuration/input manifests and generated-service evidence, or accept this narrower workflow. |
| R20 / autonomous task-specific coding-agent sweepers | [docs/DEVELOPMENT_PROCESS.md:8](D:/Magellan/docs/DEVELOPMENT_PROCESS.md:8) attributes development to Claude Code. **Documented claim; not independently established as the specified multi-agent process.** | No replayable task-agent orchestration/run artifacts were found. A narrative about one coding agent and the financial LangGraph runtime do not prove development sweepers. Supply task decomposition, execution provenance and review/validation artifacts, or approve a process substitution. This is a development-process requirement, not a reason to add irrelevant runtime agents. |
| R21 / CI sandbox validation and security/compliance merge blocking | [.github/workflows/ci.yml:13](D:/Magellan/.github/workflows/ci.yml:13) defines backend/PostgreSQL/Go, compliance, web, mobile, desktop, contract and security jobs. **CI configuration implemented; enforcement unverified.** | Actual required status checks/branch rules are hosted repository settings. [docs/DEVELOPMENT_PROCESS.md:56](D:/Magellan/docs/DEVELOPMENT_PROCESS.md:56) still tells the owner to enable them. Obtain current green CI runs and evidence that a deliberately failing compliance/security change cannot merge. Fix or scope the Windows failure and demonstrate the default web build on supported CI. |

## 3. Confirmed defects and source findings

Priority is relative to claiming production completion: **P1** should be resolved before real clients/trades or a complete-compliance claim; **P2** blocks dependable operation or complete acceptance evidence. These are audit findings, not silent requests to change product behavior.

### F01 — P1: sandbox KYC can verify a client with demo flags disabled

**Reproduced:** after setting `demo_mode`, `demo_signup` and `sandbox_any_identity` false, an authenticated seeded client at the KYC step called the sample endpoint and received HTTP 200 with `status: verified`. The endpoint has no sandbox-setting guard. The production configuration validator also accepts explicitly enabled demo identity bypasses with otherwise valid secrets. AWS disables demo-login buttons but does not disable all these other flags.

**Sources:** [backend/app/api/workflows.py:86](D:/Magellan/backend/app/api/workflows.py:86); [backend/app/agents/ekyc.py:60](D:/Magellan/backend/app/agents/ekyc.py:60); [backend/app/config.py:119](D:/Magellan/backend/app/config.py:119); [infra/aws/main.tf:409](D:/Magellan/infra/aws/main.tf:409). The main IPV path also substitutes simulated liveness for a single frame or unavailable models: [backend/app/agents/ekyc_flow.py:356](D:/Magellan/backend/app/agents/ekyc_flow.py:356).

**Work / acceptance:** separate sandbox from live deployments; block sample/one-shot bypass endpoints in live mode; require trusted verification provenance before `verified`; refuse production startup with bypass flags. Test every KYC route with flags off, forged/missing evidence, missing vision models and replayed input. A fixed head-turn sequence without a fresh challenge or trusted capture still needs replay testing.

### F02 — P1: clearance signatures do not bind the complete trade

**Reproduced:** modifying quantity from 1 to 1,000,000, changing instrument kind to AIF and changing instrument ID left an existing clearance valid. The digest covers only leg ID, side, code and amount. The Go implementation uses the same incomplete digest while kind determines venue selection. This shows a boundary weakness for a caller able to submit/alter a cleared basket; it is not a claim that an unauthenticated internet user can reach the local router.

**Sources:** [backend/app/security.py:156](D:/Magellan/backend/app/security.py:156); [router/router.go:134](D:/Magellan/router/router.go:134); [router/router.go:177](D:/Magellan/router/router.go:177).

**Work / acceptance:** define a versioned canonical executable-basket schema binding every execution-relevant field, client/account identity and units/precision. Independently reject mutations to quantity, instrument identity, kind/venue/account, amount and side in Python and Go tests.

### F03 — P1: holdings validation does not aggregate repeated sell legs

**Reproduced:** two legs each selling 75% of an instrument's held quantity produced no holdings errors, despite totaling 150%. Each leg is compared with the same original holdings and sale proceeds are accumulated separately. Tax harvesting can generate separate legs for different holding-period groups of one instrument, so multi-leg aggregation is relevant beyond an arbitrary hand-built basket.

**Sources:** [backend/app/agents/gatekeeper.py:68](D:/Magellan/backend/app/agents/gatekeeper.py:68); [backend/app/agents/tax_harvester.py:103](D:/Magellan/backend/app/agents/tax_harvester.py:103); [backend/app/agents/order_router.py:71](D:/Magellan/backend/app/agents/order_router.py:71).

**Work / acceptance:** aggregate or reserve quantities per custody account/instrument across the whole basket; reject duplicate leg IDs and invalid quantities; use actual executable proceeds for funding checks. Add a 150%-sale test, split-lot tests and post-fill cash/position invariants.

### F04 — P1: tax-loss selection and recorded sales use cheapest-tax lots instead of required FIFO

**Reproduced:** a later loss lot is selected before an older gain lot. `apply_sell` uses this same ordering when recording realized gains. The tax opportunity scan assumes selected loss lots can be sold and does not carry custody-account/folio lot constraints into execution.

**Sources:** [backend/app/agents/rebalancer.py:38](D:/Magellan/backend/app/agents/rebalancer.py:38); [backend/app/agents/order_router.py:71](D:/Magellan/backend/app/agents/order_router.py:71); [backend/app/agents/tax_harvester.py:38](D:/Magellan/backend/app/agents/tax_harvester.py:38); [backend/app/models.py:222](D:/Magellan/backend/app/models.py:222). The Income Tax Department describes FIFO for dematerialized securities; see external source E2 below. The applicability must be mapped by instrument/custody arrangement rather than generalized to every asset.

**Work / acceptance:** model custody accounts/folios, reconcile purchase lots and apply the legally applicable disposal order. Test an old profitable lot plus a newer losing lot in the same demat account: the engine must not claim a selectively realized loss that the actual disposal cannot produce. Reconcile projected and realized gains/terms after fills.

### F05 — P1: API-key scopes are bypassed by several read endpoints

**Reproduced:** an API key with **zero scopes** received HTTP 200 for client listing, full client detail, holdings and proposal detail. The invoice endpoint correctly returned 403. This is a same-firm scope bypass, not a demonstrated cross-firm leak.

**Sources:** [backend/app/api/core.py:135](D:/Magellan/backend/app/api/core.py:135); [backend/app/api/core.py:162](D:/Magellan/backend/app/api/core.py:162); [backend/app/api/holdings.py:84](D:/Magellan/backend/app/api/holdings.py:84); [backend/app/api/workflows.py:213](D:/Magellan/backend/app/api/workflows.py:213); [backend/app/security.py:132](D:/Magellan/backend/app/security.py:132).

**Work / acceptance:** apply consistent scope enforcement to every API-key route while preserving explicitly authorized client/staff access. Review mutation endpoints using only `get_principal` too. Test every role/scope combination, including empty/revoked keys and cross-firm IDs.

### F06 — P1: failed runs discard the detailed immutable audit trail

**Reproduced:** an agent recorded a step and a model call, then raised an error. After the handler committed, the only new ledger action was `agent.failed`. `db.rollback()` discarded the earlier ledger events with the business transaction.

**Sources:** [backend/app/agents/base.py:184](D:/Magellan/backend/app/agents/base.py:184); [backend/app/ledger.py:64](D:/Magellan/backend/app/ledger.py:64). Successful full-length capture is verified by [backend/tests/test_blueprint_extras.py:201](D:/Magellan/backend/tests/test_blueprint_extras.py:201) and is a genuine improvement.

**Work / acceptance:** durably preserve attempted/failed-run evidence without falsely recording business success. Use a carefully designed audit journal or separate durable event mechanism, preserve run/event correlation and ordering, and test exceptions, rollback and process termination. Also record the complete actual request schema/options and image commitments where applicable: `llm_json`/`llm_vision` currently record the textual call without all these inputs. Privacy masking should remain intentional and documented.

### F07 — P1: family segregation and fee caps lack a verified family-maintenance workflow

**Source finding:** public sign-up always creates a new Family with no distribution relationship. Staff creation can choose an existing family ID, but no reviewed onboarding step or maintenance API was found to reconcile independently signed-up dependent members or establish/update their group-distribution relationships. The gate tests one stored string; separate family rows can fragment both fee aggregation and segregation controls.

**Sources:** [backend/app/api/accounts.py:222](D:/Magellan/backend/app/api/accounts.py:222); [backend/app/api/core.py:143](D:/Magellan/backend/app/api/core.py:143); [backend/app/models.py:78](D:/Magellan/backend/app/models.py:78); [backend/app/agents/gatekeeper.py:37](D:/Magellan/backend/app/agents/gatekeeper.py:37); [backend/app/agents/fee_billing.py:21](D:/Magellan/backend/app/agents/fee_billing.py:21).

**Work / acceptance:** capture and verify dependent-family declarations, link members under audited permissions, maintain distribution/control records and block activation until checks are complete. Test two related people signing up separately and a distribution relationship added after onboarding. Do not infer a family from a shared surname alone.

### F08 — P1: Temporal delivery can lose completion/step signals

**Reproduced at the bridge boundary:** during `_down_until`, `send()` returns without sending or persisting work; the after-commit handler has already popped the event from session memory. If no later event occurs, a completed onboarding can remain unfinished in Temporal or a new workflow may never start. Signal-with-start helps later deliveries but does not recover an event that is never retried.

**Sources:** [backend/app/workflows/durable.py:86](D:/Magellan/backend/app/workflows/durable.py:86); [backend/app/workflows/durable.py:128](D:/Magellan/backend/app/workflows/durable.py:128); [backend/app/workflows/durable.py:81](D:/Magellan/backend/app/workflows/durable.py:81).

**Work / acceptance:** persist an outbox in the business transaction; deliver with idempotent sequence numbers, retries and acknowledgement; reconcile DB state with Temporal. Test server outage during start and finish, then recovery without any new client action. This audit did not run a real Temporal server.

### F09 — P1: real-money execution needs durable recovery, partial-fill handling and concurrency control

**Source finding:** Go idempotency is an in-memory map. The router launches legs concurrently; if some succeed and another fails, it returns an error without retaining successful leg acknowledgements. Python treats the basket as failed and cannot reconcile such fills. Confirmation reads proposal status before obtaining a durable per-proposal lock and does not refresh it after the ledger's transaction lock; concurrent requests can proceed with stale ORM state. Python applies local price-based fills rather than broker-reported fill prices/quantities.

**Sources:** [router/router.go:112](D:/Magellan/router/router.go:112); [router/router.go:192](D:/Magellan/router/router.go:192); [backend/app/api/workflows.py:267](D:/Magellan/backend/app/api/workflows.py:267); [backend/app/agents/order_router.py:112](D:/Magellan/backend/app/agents/order_router.py:112); [backend/app/agents/order_router.py:95](D:/Magellan/backend/app/agents/order_router.py:95).

**Work / acceptance:** persist basket and leg idempotency, atomically claim proposal execution, retain partial outcomes, consume authoritative fill reports and reconcile unknown outcomes. Test simultaneous confirmations, router restart after submission, one failed leg after a successful leg, timeout-after-fill and retried callbacks. These failure cases were not exercised against a live broker here.

### F10 — P1: invoice numbers collide across firms

**Reproduced:** the first invoice for two new firms both receives `INV/2026-27/00001`. The second raises an integrity error because invoice numbers are globally unique, although the counter is computed per firm.

**Sources:** [backend/app/agents/fee_billing.py:43](D:/Magellan/backend/app/agents/fee_billing.py:43); [backend/app/models.py:307](D:/Magellan/backend/app/models.py:307).

**Work / acceptance:** use a firm-scoped unique number or globally unique numbering scheme with an atomic sequence. Add a unique billing-period key and concurrency controls for family-cap consumption. Test two firms, repeated runs and concurrent invoices for two members of the same family. Concurrency defects are not established by the simple collision reproduction, but current read-then-write logic needs those tests.

### F11 — P1: tax and allocation calculations consume estimated rather than reconciled inputs

**Source finding:** holding entry accepts invested amount/date and infers units/cost from a simulated historical price, falling back to the earliest available price. It cannot capture actual executed units and cost. A field explicitly described as monthly take-home income is multiplied by 12 and used as the income input for surcharge. Marginal relief is expressly unmodelled; the tax engine does not expose complete taxpayer/entity/regime and acquisition-history treatment.

**Sources:** [backend/app/api/holdings.py:88](D:/Magellan/backend/app/api/holdings.py:88); [backend/app/api/holdings.py:48](D:/Magellan/backend/app/api/holdings.py:48); [backend/app/api/holdings.py:205](D:/Magellan/backend/app/api/holdings.py:205); [backend/app/api/holdings.py:255](D:/Magellan/backend/app/api/holdings.py:255); [backend/app/compliance/tax.py:34](D:/Magellan/backend/app/compliance/tax.py:34); [backend/app/compliance/tax.py:17](D:/Magellan/backend/app/compliance/tax.py:17).

**Work / acceptance:** distinguish illustrative portfolio inputs from verified advice/tax inputs; accept actual account/quantity/cost/charges and reconcile statements. Separate take-home cash-flow planning from taxable-income inputs. Obtain a reviewed tax decision table, implement the supported regimes/categories and flag unsupported cases. Verify boundary dates, old holdings, relief, costs and projected-versus-realized savings.

### F12 — P2: “daily sweep” scheduling is not durable

**Source finding:** every application process sleeps for 24 hours before running its own sweep. Restarting resets the timer; multiple processes can run duplicate sweeps; no persistent due-time/catch-up record is present. Research also advances simulated global prices as part of each firm's sweep.

**Sources:** [backend/app/main.py:53](D:/Magellan/backend/app/main.py:53); [backend/app/agents/orchestrator.py:44](D:/Magellan/backend/app/agents/orchestrator.py:44); [backend/app/agents/research.py:61](D:/Magellan/backend/app/agents/research.py:61).

**Work / acceptance:** use a durable scheduled workflow/job, firm/date idempotency and globally controlled market updates. Demonstrate a restart just before due time, downtime spanning a day, multiple replicas and exactly one completed sweep per intended interval.

### F13 — P1: a short agreement template is not demonstrated coverage of mandated agreement terms

**Source finding:** the agreement has ten broad clauses. It has no CeFCoM guidance and no complete Annexure A/MITC mapping. The UI's privacy/terms documents do not substitute for required content in the advisory agreement.

**Sources:** [backend/app/agents/agreement.py:42](D:/Magellan/backend/app/agents/agreement.py:42); external E1 below. **Work / acceptance:** have the full template mapped clause-by-clause to the applicable primary requirements; record approved version, signatory evidence, delivered signed artifact and acceptance date. Test fee modes, client categories and permitted variations. This is a specific evidence/content gap, not a comprehensive legal opinion.

### F14 — P2: local validation is not entirely green

**Reproduced:** the Windows immutable-asset cache test fails, and the default Turbopack build panics locally; webpack succeeds. [backend/app/main.py:154](D:/Magellan/backend/app/main.py:154) uses a forward-slash prefix check; normalize platform paths and re-test Windows/Linux. [backend/tests/test_accounts.py:169](D:/Magellan/backend/tests/test_accounts.py:169) is the failing assertion. For the build, establish a passing supported toolchain/default command and green CI; do not treat the alternate build as proof the existing default passed.

## 4. Live integrations that are still missing

| Integration | Source evidence | Work needed and objective acceptance |
|---|---|---|
| UIDAI / DigiLocker / CKYC | [backend/app/integrations/identity.py:78](D:/Magellan/backend/app/integrations/identity.py:78); [backend/app/integrations/identity.py:96](D:/Magellan/backend/app/integrations/identity.py:96); [backend/app/integrations/identity.py:112](D:/Magellan/backend/app/integrations/identity.py:112) | Authorized provider access, authenticated requests/responses, consent/evidence handling, expiry/error/retry behavior. Verify both positive and negative provider results; no fabricated pass in live mode. |
| Video IPV | [backend/app/integrations/vision.py:110](D:/Magellan/backend/app/integrations/vision.py:110); [backend/app/agents/ekyc_flow.py:356](D:/Magellan/backend/app/agents/ekyc_flow.py:356) | Fresh challenge/capture provenance, replay/presentation-attack controls and reviewed geographic/retention requirements. Validate real devices and fail closed when evidence is inadequate. |
| Aadhaar eSign | [backend/app/integrations/sandbox.py:49](D:/Magellan/backend/app/integrations/sandbox.py:49); [backend/app/agents/agreement.py:135](D:/Magellan/backend/app/agents/agreement.py:135) | Create genuine requests, verify provider callback and signed artifact, bind to the exact agreement, deliver a copy and preserve evidence. |
| Prices/company news/filings | [backend/app/market.py:37](D:/Magellan/backend/app/market.py:37); [backend/app/integrations/sandbox.py:99](D:/Magellan/backend/app/integrations/sandbox.py:99) | Licensed inputs, identifiers, timestamps, stale/missing price policy, corporate actions/NAV scheduling and reproducible product-score updates. The separate SEBI RSS reader is progress, not a replacement for these. |
| BSE/NSE/MFU/equity broker | [router/router.go:98](D:/Magellan/router/router.go:98); [backend/app/agents/order_router.py:41](D:/Magellan/backend/app/agents/order_router.py:41) | Actual adapters and account mapping; acknowledgements, rejects, partial fills, cancellation, reconciliation and durable idempotency. Resolve F02/F03/F04/F09 first. |
| Payments/CeFCoM | [backend/app/integrations/sandbox.py:56](D:/Magellan/backend/app/integrations/sandbox.py:56) | Real provider initiation and status verification, signed/idempotent callbacks, receipts, reversals/refunds and reconciliation against invoices. |
| SCORES | [backend/app/integrations/sandbox.py:75](D:/Magellan/backend/app/integrations/sandbox.py:75); [backend/app/integrations/sandbox.py:82](D:/Magellan/backend/app/integrations/sandbox.py:82) | Confirm a permissible mechanism; ingest actual references, route deadlines, submit completed ATR and retain acknowledgements. A synthetic “accepted” response is insufficient. |

Licences and commercial access cannot be replaced by more mock code. These dependencies must be resolved or explicitly accepted as sandbox scope before claiming completion.

## 5. Specification corrections and primary references

**E1 — Fee baseline, family records and agreement requirements.** SEBI's [6 February 2026 IA Master Circular](https://www.sebi.gov.in/sebi_data/attachdocs/feb-2026/1770375291405.pdf), pages 7–10, retains the INR 151,000 fixed cap, describes PAN/family controls, and requires Annexure A/MITC agreement terms plus CeFCoM guidance. The implemented fee value has primary-source support; reverting to the PDF's older INR 125,000 is not the recommended resolution. Update the accepted specification and validate the complete rule pack against applicable amendments. This audit checked these provisions, not every law applying to an RIA.

**E2 — Disposal order.** The Income Tax Department's [sale-of-shares guidance](https://www.incometaxindia.gov.in/en/sale-of-shares) specifies FIFO for demat holding period and cost determination. This supports F04's concern about arbitrary lot selection. Obtain current instrument/account-specific tax review before implementation is approved.

**E3 — Audit technology.** AWS's [services in full shutdown list](https://docs.aws.amazon.com/general/latest/gr/full_shutdown_services.html) records QLDB end of support on 31 July 2025. A formally accepted alternative is appropriate. PostgreSQL plus anchoring is still a substitute requiring a threat model and deployment proof; an explanation does not establish equivalence by itself.

**Other acceptance decisions:** approve the actual model/hosting arrangement, generic versus custom vision, custom UI components, AIF/manual execution limits and the non-discretionary operating model. The PDF itself requires client confirmation, so adviser/client approval should not automatically be treated as a defect. A configurable connection to an external provider does not satisfy local hosting merely because the setting is named `vllm`.

## 6. Additional production readiness gaps

These items are relevant to the PDF's broad readiness/compliance objective, but many are not individually named requirements. They should not be used to inflate a literal feature-completion score.

- **Deployment and residency:** complete the omitted services in the Mumbai topology, review all configurable endpoints and notification content, and verify real backups, restores, failover, secrets and encryption/key rotation. The witness must be independently trusted, not only another container under the same administrator.
- **Database evolution:** [backend/app/db.py:114](D:/Magellan/backend/app/db.py:114) provides ad-hoc additive changes, not versioned migrations with rollback/data-migration validation. Required extensions may silently be absent. Establish migrations and strict production readiness checks.
- **Account/session controls:** web tokens use localStorage ([web/lib/api.ts:45](D:/Magellan/web/lib/api.ts:45)); MFA/SSO and verified-email enrollment are not demonstrated. Define the authentication/session design appropriate for actual advisory accounts. Demo reset-message exposure must be impossible in live mode.
- **Outbound delivery:** [backend/app/webhooks.py:47](D:/Magellan/backend/app/webhooks.py:47) and [backend/app/push.py:55](D:/Magellan/backend/app/push.py:55) are asynchronous delivery paths without a demonstrated durable retry/receipt lifecycle. Expo payloads include client-related content. Resolve delivery guarantees and data handling before describing alerts as dependable/localized.
- **Native mobile:** camera, biometrics, push credentials and actual Android/iOS execution require device tests. [mobile/src/notifications.ts:18](D:/Magellan/mobile/src/notifications.ts:18) requires Expo project configuration. A JavaScript export cannot establish delivery or device security.
- **Legal/operational scope:** template/rulepack review, record retention, approved evidence of AUA/family relationships, incident procedures and regulatory submission processes require operational sign-off. Passing arithmetic tests proves the selected rules execute as coded, not that the selected rules exhaust the legal obligations.
- **Development assurance:** actual security-scan results, PostgreSQL/Timescale/pgvector integration, Go race tests, Temporal recovery and real OCR/vision remain acceptance evidence to obtain. Existing tests often use mocks/fallbacks. Local coverage above 80% is not a completeness percentage.

## 7. Work needed before claiming full completion

| Order | Deliverable | Acceptance evidence |
|---|---|---|
| 1 | Agreed requirements baseline | Every R01–R21 mapped to an owner, accepted scope and measurable criterion; approved decisions for fees, ledger, model, vision, UI and development-process substitutions. |
| 2 | Correct safety and authorization boundaries | F01–F07 fixed; regression checks reject unsafe KYC, unsigned trade-field changes, aggregate oversells, invalid disposal assumptions and missing API scopes; failed attempts retain audit evidence. |
| 3 | Durable execution, onboarding and billing | F08–F12 fixed; replayable outage/restart/concurrency demonstrations, partial-fill recovery, correct per-firm invoice numbering and authoritative portfolio/tax inputs. |
| 4 | Reviewed agreements and tax/rule coverage | F13 resolved with approved clause/rule traceability, authoritative citations, unsupported-case handling and signed-document lifecycle. |
| 5 | Real external services | Authorized adapters and end-to-end positive, negative, timeout and reconciliation cases for every integration in section 4. Otherwise an explicitly narrower sandbox acceptance. |
| 6 | Complete regional deployment | Running inference, workflow, storage, ledger anchoring, gateway and applications in approved locations; validated data flows, backups/restores and operations evidence. |
| 7 | Reproducible validation and delivery | F14 addressed; green required CI at the release commit, demonstrated blocked merge on failed checks, PostgreSQL/Go/Temporal/OCR coverage, real-model evaluation and native-device journeys. |
| 8 | Final acceptance | All requirement rows closed with evidence, accepted deviations recorded and no unresolved production-blocking findings. Operational/regulatory approval should be distinct from the engineering test report. |

## 8. What changed since the earlier audit

The earlier report must not be read as the present state. Full successful-call prompt/response storage, per-step ledger events, head-turn liveness logic, surcharge/cess, a SEBI feed reader, expanded mobile screens, mobile/desktop/contract CI jobs and deterministic contract generation now exist. Their old “absent” descriptions are superseded. The current defects and remaining gaps above explain why those improvements still do not establish full completion.

**Accurate current description:** a broad sandbox implementation of the blueprint, with many working core flows and test coverage, but unresolved live integrations, reproduced safety/authorization/audit/billing defects, infrastructure and assurance gaps, and specification substitutions requiring acceptance.
