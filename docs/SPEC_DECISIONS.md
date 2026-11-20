# Spec decisions and deviations

The blueprint is the source of truth for scope. This file records every place where
the build differs from it, why, and what it would take to close the gap. Regulatory
facts were checked on 2026-11-06. Most were confirmed from secondary sources (law
firm notes, financial press), not SEBI's primary text. **A qualified compliance
professional must review the rule pack before any production use.**

## Corrections to the blueprint

| Blueprint says | Built as | Why |
|---|---|---|
| Flat fee cap ₹1,25,000 per family per year | **₹1,51,000** (rule pack `SEBI-IA-2025`). The ₹1,25,000 figure is kept as historic pack `SEBI-IA-2020`. | Limit was raised by SEBI's January 2025 IA guidelines, after the Second Amendment Regulations notified 16 Dec 2024. |
| Fee cap applies to every client | Applies to **individual and HUF** clients only. Non-individual and accredited-investor fees are contractual. | Circular SEBI/HO/MIRSD/MIRSD-PoD/P/CIR/2025/48 (2 Apr 2025) and the MITC. |
| Amazon QLDB for audit | **Hash-chained, append-only ledger in PostgreSQL**, with database triggers that reject UPDATE/DELETE and Merkle checkpoints. | QLDB reached end of support on 31 Jul 2025; AWS points users to Aurora PostgreSQL. |
| "Claude 3.5 Sonnet hosted locally via vLLM" | Two separate provider modes: `vllm` (self-hosted open-weight models) and `anthropic` (Claude API). | Claude weights are not available for self-hosting, and vLLM serves open-weight models. Only the `vllm` path keeps inference inside your own infrastructure. |
| "Portfolio Management (PMS)" and "auto-rebalancing" | **Non-discretionary**: agents propose, adviser approves, client confirms with one tap. Nothing executes without the client. | Discretionary portfolio management is a separate SEBI licence (Portfolio Managers). An RIA advises. |
| Gatekeeper covers "execution and advisory to the same family" | Also enforces: no implementation fee, direct plans only, and client freedom to execute elsewhere. | IA implementation services must be in direct schemes, free of charge and optional for the client. |

## Added because regulation requires it (not in the blueprint)

- **AI-use disclosure.** IAs must disclose the extent of AI tool use when entering the
  advisory agreement (Jan 2025 guidelines), and remain solely responsible for advice,
  data security and compliance (Reg 15(14), as reported). For an AI-native platform
  this is central, so the Agreement Agent always inserts the clause and the
  gatekeeper refuses execution without it.
- **Advance fee limit**: up to one year, by client agreement (Apr 2025 circular).
- **Family definition**: individual, dependent spouse, dependent children, dependent parents.
- **Five-year record retention** of KYC, agreements, risk profiles, invoices, communications.
- **Aadhaar handling**: only the last four digits are ever stored; no document images are
  persisted. This reflects the usual masking practice and needs confirming against
  UIDAI and SEBI KYC circulars.
- **SCORES timeline**: 21 days to file the Action Taken Report on SCORES 2.0.
- **Performance claims**: Client Comms blocks unverified past-performance and
  assured-return language (PaRRVA regime, operational from May 2026).

## Infrastructure: blueprint against build

| Blueprint | Built | Notes |
|---|---|---|
| Next.js, React Native, Tailwind, shadcn/ui | As specified | shadcn-style components written in the repo |
| FastAPI, Go execution router, Kong | As specified | Kong in Docker Compose; the API also applies its own key auth and limits |
| LangGraph | As specified | Daily sweep supervisor |
| Temporal.io | **Temporal**, in Docker Compose with its web UI on port 8233 | Each onboarding is a Temporal workflow with durable timers: quiet clients get reminders, then the adviser gets an alert. The database stays the record of the current step |
| PostgreSQL with TimescaleDB | As specified | Daily closes and intraday ticks are hypertables; intraday ticks are kept 7 days |
| Qdrant or pgvector | **pgvector** with real embeddings (`nomic-embed-text` through Ollama) | Rulebook and per-client memory. Falls back to local hashing when no model is reachable |
| Llama 3.3 70B or Claude via vLLM | `llama3.1:8b` through Ollama on this laptop; vLLM settings ready for 70B | 70B needs about 40 GB of GPU memory even quantised; this laptop has 8 GB |
| Custom optical models for Indian ID cards | Tesseract OCR plus OpenCV YuNet face detection and SFace face recognition, all on the server | Training custom models needs a licensed ID dataset |
| Amazon QLDB or Hyperledger Fabric | Hash-chained PostgreSQL ledger plus **outside anchoring**: an independent witness service with signed receipts, or S3 Object Lock | QLDB reached end of support on 31 Jul 2025 |
| AWS Mumbai | **Terraform for ap-south-1** in `infra/aws`, validated but not applied | Needs an AWS account. The live demo runs on this laptop |
| Real-time market data | **Real NSE prices** for shares and ETFs (stock-nse-india, unofficial, every 20 s in market hours) and **AMFI daily NAVs** for funds, streamed to the browser; every NSE stock and ETF can be added as a holding; the one fictional AIF has a declared NAV | NSE has no public API; a licensed exchange feed or the broker's API (Angel One SmartAPI) replaces the market-feed service for production |

## Sandboxed integrations

All of these need licences, memberships or commercial agreements the project does not
have. Each is a real adapter interface backed by a simulator, labelled **Sandbox** in the UI.

UIDAI Aadhaar OTP e-KYC · CKYC/KRA · DigiLocker · Aadhaar eSign · video IPV liveness and face match · BSE StAR MF · NSE NMF II · MFU ·
equity broker · SCORES 2.0 · market data and news feeds · payment collection · CeFCoM.
I found no evidence of a public SCORES API for regulated entities, so a live integration
may not be possible.

All instruments and news are **fictional** by design, so that synthetic prices and
headlines are never attached to real companies or funds.

## Confidentiality (WildCatter terms)

- Do not push to any public repository; upload only to WildCatter's GitHub, with permission.
- The live demo needs a password to enter; one-click demo sign-in is off unless `DEMO_LOGIN` is set,
  and in production that also requires `DEMO_ACCESS_CODE`.
- Do not list this work on a résumé or public document without written permission.
- Claude API calls send prompts to a third party. PAN, Aadhaar, phone and email are
  redacted first. Use `LLM_PROVIDER=vllm` where that is not acceptable.

## Not in the blueprint, added for a usable product

- **User roles.** The blueprint names advisers (RIAs) and clients. The compliance officer and admin
  roles were added: compliance owns fees, grievances, audit and identity reviews, and admin owns API
  keys. SEBI expects advisory firms to have a compliance officer.
- **Accounts.** Client sign-up, password reset, lockout and password change. Passwords need 8 to 128
  characters with an uppercase letter, a lowercase letter, a number and a symbol, and common breached
  passwords are refused. The same rules apply on the server for sign-up, reset and change.
- **Terms of Service and Privacy Notice** at `/terms` and `/privacy`, written for the SEBI IA Regulations
  and the Digital Personal Data Protection Act, 2023. Fee limits, retention years, complaint deadlines and
  where the AI model runs come from `GET /v1/legal`, which reads the same rule pack and settings the
  platform enforces. Sign-up records the accepted versions as a `consent.accepted` audit event. If the wording
  changed while someone was signing up, sign-up is refused until they reload. These are sandbox documents
  for a fictional firm, and a real firm's lawyers must review them.

## Closed after the external review (2026-11-12)

A technical review of the build against the blueprint found these gaps. Each is now closed:

- **Complete audit capture.** Every model call is written to the hash chain in full: the whole masked
  prompt, every message of a conversation, the full response, and the SHA-256 of the exact unmasked
  input. Every analytical step is a ledger event (`agent.step`), and each run ends with
  `agent.run_completed`, which carries the output and a hash of the step list. Previously prompts were
  cut at 2,000 characters, conversations kept only the last message, and steps lived only in an
  editable table.
- **Liveness.** The video check now runs a head-turn challenge on this server: nine frames while the
  person looks straight, turns left and turns right. The nose's position between the eyes must swing
  both ways, the same face must stay in view, and there are three tries before the file goes to a
  person. A printed or on-screen photo cannot pass. A replayed video of the person could, so a
  certified provider's liveness check is still needed in production. Location stays simulated.
- **Tax.** Capital-gains tax now includes the 4% Health and Education Cess and the surcharge bands for
  individuals and HUFs (10%, 15%, 25%), capped at 15% for equity and long-term gains. Clients have an
  annual income field for the band. Marginal relief near each threshold is not modelled.
- **Live regulatory feed.** SEBI's public RSS feed (`https://www.sebi.gov.in/sebirss.xml`) is read every
  hour. Items are sorted into circulars, regulations, orders and press releases; those that concern
  investment advisers raise a compliance alert and show on the Research page. This is a real source,
  not a simulator. Company news and filings remain synthetic.
- **CI coverage.** Jobs for the mobile app (type check and bundle), the desktop app, and the API
  contract were added. See [DEVELOPMENT_PROCESS.md](DEVELOPMENT_PROCESS.md).
- **Mobile parity.** The phone app now covers the whole client journey, not just the portfolio: account
  opening with the same password and field rules as the web, e-KYC with the phone camera or gallery for
  both cards and the head-turn video check, the risk conversation, signing the risk profile, reading and
  eSigning the agreement, one-tap confirmation, holdings, invoices, password reset and change. Staff get
  the daily sweep, the approvals queue with gatekeeper checks, client files, compliance identity decisions
  and agreement drafting. Added for phones: Face ID / fingerprint unlock, and push notifications through
  Expo when a proposal is approved, an agreement is ready, an identity file is decided, or a client
  confirms or declines (`POST /v1/me/devices`; messages go only after the database commit).
- **A client's own data.** Clients (or their adviser) can declare holdings one purchase at a time, with
  the cost taken from the price on the purchase date; set the cash they want advice on; and record
  monthly income, expenses, loan repayments, an emergency fund and goals. A sandbox statement import
  stands in for a Consolidated Account Statement (CAMS, KFintech, NSDL, CDSL) or Account Aggregator
  import, which need those providers' agreements. Every declaration is on the audit ledger, the adviser
  is notified, and stated income sets the surcharge band for tax estimates. Goals show the monthly
  saving needed with no growth assumed, so nothing implies a return. Available on the web portal
  (Investments and Money plan) and the mobile app; advisers see the money plan on each client file and
  can correct holdings from it.
- **Standard fee template.** With `AUTO_DRAFT_AGREEMENT` on (the demo default), the Agreement Agent
  drafts from the firm's standard fee (`STANDARD_FEE_MODE`, `STANDARD_FEE_VALUE`; 1% of assets a year)
  as soon as the client signs their risk profile, and sends it for eSign. If that fee would break a
  limit, or the setting is off, the client waits for the adviser to set terms, as before. No SEBI rule
  requires a waiting period before an agreement is drafted.
- **AI-assisted development.** How the platform was built by an autonomous coding agent, and the code
  generated from the API contract, are described in [DEVELOPMENT_PROCESS.md](DEVELOPMENT_PROCESS.md).

## Verification status (2026-11-08)

| Area | Status |
|---|---|
| Backend suite | Passing on SQLite and PostgreSQL 16, Linux, with the real Go router |
| Go router | `go vet`, `gofmt` and `go test -race` passing on Linux |
| Python and Go clearance agreement | Byte-for-byte, including rounding-boundary amounts |
| Production image | Built and run with TimescaleDB, pgvector, Temporal, the audit witness, Kong, Tesseract and OpenCV; smoke test 27 of 27 |
| Demo rehearsal (`scripts/rehearse.py`) | Every step of the demo script run on the real model, with the model's writing reviewed |
| Model outage drill | With the model unreachable, the sweep took 0.3s, the app kept working and the sidebar said so |
| Restart durability | Onboarding resumed mid-conversation after a container restart |
| Self-hosted LLM | **The AI used here.** Live check 7 of 7, all calls answered by the model, on `llama3.1:8b` through Ollama. Works from the Docker stack too. A full sweep takes about 9 to 17 seconds once warmed up. |
| Reading client answers (`scripts/llm_eval.py`) | See the note below |
| Claude API | **Optional and deferred.** Request shape and failure handling tested against a local stand-in; no live call has been made. |
| Web | Full journeys driven in a browser, light and dark |
| Temporal | Workflow logic tested on Temporal's time-skipping test server (a client quiet for 7 days gets 3 reminders and an alert). Live: every seeded onboarding ran as a Temporal workflow, visible in its web UI |
| pgvector and embeddings | All 29 memory passages embedded by `nomic-embed-text` and searched with pgvector; the Copilot recalled a client's agreement terms from memory |
| Audit anchoring | Live: the witness signed each checkpoint; changing a checkpoint root in PostgreSQL was detected, then restored. S3 Object Lock tested against a mocked S3 |
| Face recognition | YuNet and SFace checked on real photos: same person 0.86 after flipping and resizing, different people 0.20, threshold 0.363. Not yet run on a live webcam. Since 2026-11-17 the client also uploads a photo of themselves, in its own step after CKYC and before the video check (the ID cards are sandbox specimens; the photo must be a real face); the video check compares the camera with it (and with the card photo when one is found). These face checks run in demo mode too: only the licensed record checks (UIDAI, DigiLocker, CKYC) are simulated there, so an empty camera or another person never passes. The uploaded photo proves the camera shows the person in the photo, not who that person is; with real UIDAI access the Aadhaar photo would be the reference |
| AWS Mumbai | `terraform validate` passes with the AWS provider. Not applied: needs an AWS account |
| Accounts and e-KYC | Sign-up, every e-KYC step, compliance approval and password reset driven in a browser against the Docker stack. Real OCR read all six sample cards (PAN and Aadhaar) correctly. The camera path is covered by tests but was not run on a real webcam, because the test browser blocks cameras. |
| Desktop | Electron app loaded the live server on Windows. Unsigned NSIS installer built (121 MB); packaged app starts. **Installer itself not run; a code-signing certificate is needed for wider use.** |
| Mobile | Full client journey and staff approvals driven at phone size through React Native Web on 2026-11-13: sign-up with field errors, e-KYC (OTP, DigiLocker, OCR of both cards, CKYC, video-call route, compliance approval on the phone), risk chat with a free-text answer, profile signing, fee refusal at ₹2,00,000 then a ₹1,00,000 agreement, scroll-to-sign eSign, daily sweep, adviser approval, a client confirmation stopped by the gatekeeper, and password reset. Android and web bundles build. **Camera capture, Face ID / fingerprint unlock and push delivery need a real phone and are not yet verified on one.** |
| Render | Blueprint written. **Not yet deployed:** needs a repository, which needs WildCatter's permission. Render cannot reach Ollama on a laptop, so that demo would run on fallbacks unless a model is hosted for it. |
| Not used | Qdrant (pgvector is used instead), a live AWS deployment (Terraform written, not applied) and real ID documents (sandbox identities only). Temporal **is** used; see its row above |

**Reading client answers.** The blueprint names Llama 3.3 70B; this machine runs the much smaller
`llama3.1:8b`, so production accuracy should be better but must be measured. First score on 13 unseen
answers: 11 of 13, with 1 overstating risk. Those cases then informed later fixes, so later scores on
them are not a clean measure. Attacks stopped: 6 of 6. A misreading is only ever a suggestion that the
client must confirm with a tap, so these figures affect convenience, not recorded answers.
