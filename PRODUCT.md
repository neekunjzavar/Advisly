# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users

Two primary audiences, weighted equally:

- **SEBI-registered investment advisers (RIAs).** They onboard clients, review agent-drafted proposals, publish recommendations and run their practice under SEBI's Investment Adviser Regulations. Each holds NISM Series X-A and X-B certifications. They are the firm's paying side.
- **Retail investors (clients).** They open an account, complete e-KYC, sign a risk profile and an advisory agreement, choose an adviser, and approve, decline or question the advice they receive.

Secondary audiences who work in the same product:

- **Compliance officers:** identity reviews, fee billing, SCORES grievances, the audit ledger.
- **Firm administrators:** team, invitations, adviser applications, API keys.

## Product Purpose

Advisly is an AI-native operating platform for SEBI-registered investment advisers. Fifteen agents run onboarding, advice, execution and compliance, so one adviser can serve far more clients without cutting regulatory corners. Clients get a regulated adviser with time for them, and advisers get a back office that does the paperwork.

Success means:

- an adviser serves more clients with the same hours;
- a client goes from question to confirmed decision quickly;
- no regulated outcome is ever produced by a model on its own.

## Positioning

Models read and write language; code decides. An LLM drafts notes, reads filings and holds the risk conversation. It never produces a risk score, fee limit, tax figure or trade clearance: those come from versioned rule code with citations. Every trade needs two human decisions: the adviser approves and the client confirms. A gatekeeper of 13 hard checks then runs, with no override for anyone. The router verifies a signed clearance over the exact basket, and every step lands on a hash-chained audit ledger checked by an independent witness.

## Operating Context

- **Mobile first.** The phone app is the primary surface and must work on both Android and iOS. It is a React Native (Expo) app in `mobile/`, covering the full client journey (sign-up, e-KYC with camera, risk profile, agreement and eSign, portfolio, one-tap confirmation) and staff approvals. The Next.js web app (`web/`) and the Windows Electron wrapper (`desktop/`) also exist and follow the mobile app's lead.
- **Regulatory frame.** The SEBI IA Regulations and Master Circular govern the product:
  - Fee cap of ₹1,51,000 per family per year.
  - Direct plans only.
  - No fee for execution.
  - Advice kept apart from distribution at the family level.
  - AI use disclosed in the client agreement.
  - SCORES grievance clocks.
- **Client–adviser relationship.** Clients choose their adviser from a neutral, alphabetical list. Advisers see a client only after accepting their request. Published recommendations are immutable, versioned records.
- **Daily rhythm.** A supervisor agent runs a morning sweep across every client: research, rebalancing, tax-loss harvesting, client communications and compliance. Advisers then review the proposals it produced.
- **Market data.**
  - Shares and ETFs use NSE's latest traded price.
  - Mutual funds use AMFI's daily NAV.
  - Trades are sized as the market sizes them: whole shares for equities, rupee amounts for funds.

## Capabilities and Constraints

- **Agents (15).**
  - Supervisor.
  - Onboarding: e-KYC, risk profiling, agreement and mandate.
  - Advice: research and valuation, rebalancing, tax-loss harvesting, client communications, adviser copilot.
  - Execution: order routing, segregation gatekeeper.
  - Compliance: fee cap and billing, audit ledger, SCORES grievances, compliance sentinel.
- **AI model.** Llama 3.1 8B on a private Ollama server, with deterministic rule-based fallbacks when no model is reachable.
- **Licensed systems are simulated.** UIDAI Aadhaar e-KYC, DigiLocker, CKYC/KRA, Aadhaar eSign, BSE StAR MF, NSE NMF II, MFU and broker order APIs need licences or agreements only a registered firm can sign. Each sits behind an adapter that runs against a sandbox today.
- **Real today:**
  - OCR of ID cards (Tesseract).
  - Face match and liveness checks.
  - NSE and AMFI prices.
  - A read-only Angel One SmartAPI connector.
  - Email through Brevo.
  - Durable onboarding workflows (Temporal).
- **Undecided.**
  - Production hosting for the AI model. The Render demo can't run Ollama and falls back to rules.
  - Whether the phone app should follow each OS's native conventions or keep one shared look.

## Brand Commitments

- **Name:** Advisly.
- **Confidential.** This is WildCatter Ventures' intellectual property, built as an assignment. No public showcases, case studies, testimonials or portfolio use, and nothing published outside WildCatter without their written permission.

## Evidence on Hand

- A working product with seeded synthetic firms (Northstar, Meridian) and fictional clients (Priya Nair, Isha Verma, Rohit Kapoor and others). Demo flow: `docs/DEMO_SCRIPT.md`.
- Architecture, spec decisions and audits in `docs/`.
- A live demo on Render, and the full stack with the AI model through a local tunnel.
- A real prototype output usable as an example: a synthetic client's tax-loss harvest saving ₹6,622 after costs, with 13 of 13 gate checks passed.
- **Absent, and must not be fabricated:** real customers, real advisers using the product, testimonials, press, usage metrics, licences held, and partnerships with UIDAI, DigiLocker, exchanges or brokers.

## Product Principles

1. **Phone first, on both platforms.** Every journey must be complete and comfortable on an Android or iOS phone before it is considered done.
2. **Adviser and client carry equal weight.** A change that helps one side must not make the other side's job harder.
3. **Code decides, people approve.** AI drafts and explains; regulated outcomes come from rule code, and money moves only after an adviser approves and a client confirms.
4. **Confidential by default.** Nothing about the product is shown publicly without WildCatter's written permission.
