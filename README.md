# Advisly

An AI-native operating platform for SEBI-registered investment advisers. Fifteen agents run
onboarding, advice, execution and compliance. Advisers and clients make the decisions, and
regulatory rules are enforced by fixed code that no model can change.

> **Confidential.** This is WildCatter Ventures assignment work. Do not push it to a public
> repository, list it on a résumé, or share it without their written permission.
> All data and all external systems here are synthetic or simulated.

## What is here

| Path | What it is |
|---|---|
| `backend/` | FastAPI service: agents, rule packs, audit ledger, REST API |
| `router/` | Go execution router; refuses any basket without a signed clearance |
| `web/` | Next.js client for advisers, compliance staff and clients |
| `desktop/` | Electron app for Windows |
| `mobile/` | React Native (Expo) app: the whole client journey (sign-up, e-KYC with camera, risk profile, agreement and eSign, portfolio, one-tap confirmation) and staff approvals |
| `infra/`, `Dockerfile`, `docker-compose.yml`, `render.yaml` | Deployment and Kong |
| `scripts/` | Deployment smoke test and live-model check |
| `market-feed/` | Node service that reads NSE prices (unofficial, via stock-nse-india) for the app |
| `docs/` | [Architecture](docs/ARCHITECTURE.md), [spec decisions](docs/SPEC_DECISIONS.md), [demo script](docs/DEMO_SCRIPT.md) |

## How it works

**Client.** Opens an account, finishes set-up (e-KYC, risk profile, agreement and eSign), then chooses an
adviser before reaching the dashboard. Their records open to that adviser only once the adviser accepts.
On web and mobile the client keeps their holdings (each purchase with its own date and cost) and a money
plan (income, spending, loans, emergency fund, goals). They read recommendations in the Advice inbox, ask
questions on them, and approve or decline. Nothing is traded without their approval.

**Adviser.** Accepts client requests and works from each client's workspace. The portfolio check measures
every client against their agreed bands, and the tax-harvesting scan finds losses worth booking. Both
suggest a basket, worked out by fixed rules, which the adviser turns into a private draft. A draft needs
a rationale and a note in plain words for the client. The adviser can write the note or have the AI draft
it, then reads it before publishing; no model-written text reaches a client unseen. Before publishing the
adviser can estimate the impact (allocation before and after, tax, exit loads) and run the compliance
checks. Advice cannot be published to a family the firm's group also sells products to. Other pages cover
fees and invoices, grievances (from the SEBI SCORES sandbox), research, the Copilot, and the audit
ledger, a SHA-256 chain that "Verify chain" recomputes.

## Run it

The demo runs from this laptop, with the full stack: PostgreSQL/TimescaleDB, the Go router, Kong and
Ollama. This checks everything, starts it, and loads the AI model:

```bash
python scripts/demo.py start
```

Use `check` to test readiness, `reset` for fresh data, and `stop` to shut down. Then open
http://localhost:8000 and sign in. API reference: http://localhost:8000/docs.

An empty database is seeded with the fictional Northstar firm only. `reset` first copies the current
data into `backups/` (skip that with `--no-backup`). Those copies hold every account made by hand, so
`backups/`, `.env` and the database files are kept out of git and must never be uploaded.
Temporal's workflow view: http://localhost:8233.

The stack: the app container (API, web, Go router, Temporal worker, live market feed), PostgreSQL
with TimescaleDB and pgvector, Temporal, the audit witness and Kong. Ollama runs on the laptop with
two models:

```bash
ollama pull llama3.1:8b
```

```bash
ollama pull nomic-embed-text
```

AWS Mumbai deployment code is in [infra/aws](infra/aws/README.md).
To present it, follow [the demo script](docs/DEMO_SCRIPT.md).
Kong proxies the API at http://localhost:8181/v1.

Without Docker, using SQLite and the in-process router:

```bash
cd backend && python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
```

```bash
cd web && npm ci && npx next build
```

```bash
cd backend && .venv/Scripts/python -m uvicorn app.main:app --port 8000
```

Desktop, with the server running:

```bash
cd desktop && npm ci && npm start
```

Mobile. Install **Expo Go** on the phone and sign in to Expo on both the phone and the laptop
(`npx expo login`, or set `EXPO_TOKEN`). With the demo stack running on the same laptop and the phone on
the same Wi-Fi, scan the QR code: the app takes the server's address from the Expo connection. Set
`EXPO_PUBLIC_API_URL` only to point the app at a server somewhere else:

```bash
cd mobile && npm ci && npx expo start
```

Push notifications need an Expo project ID: run `npx eas init` once in `mobile/` (it adds the ID to
`app.json`). Without it the app works and says, on the Account screen, that notifications are not set
up. In Expo Go, push works on iPhone; Android needs a development build (`npx expo run:android`).
The `owner` and `extra.eas.projectId` in `mobile/app.json` belong to one Expo account; to build under
another, change `owner` and run `npx eas init` again.

## Accounts and sign-in

Everyone signs in with email and password. Passwords are stored as scrypt hashes in the `users`
table, five wrong attempts lock an account for 15 minutes, and changing a password signs out every
other session. Clients can open their own account (**Open an account**), and anyone can reset a
forgotten password by email.

The seeded fictional staff and clients share the password in `DEMO_PASSWORD`; the accounts are
listed in [the demo script](docs/DEMO_SCRIPT.md). One-click role buttons exist for rehearsals
(`DEMO_LOGIN=true`) but are off by default. `scripts/demo.py` writes random secrets to `.env` on
first start.

## Demo settings

These are on for the demo. Turn them off wherever real clients sign up, such as a Play Store release.

| Setting | Default | What it does |
|---|---|---|
| `DEMO_MODE` | on | Seeds the fictional firm, advisers and clients on an empty database, and approves adviser applications automatically. Off: you need a real firm with advisers before anyone can sign up. |
| `DEMO_SIGNUP` | on | Shows a "Demo mode" switch on sign-in and sign-up. An account opened with it passes the simulated record checks and gets the standard agreement at once. The video check stays real. |
| `DEMO_PASSWORD` | `Magellan@2026` | Password of the seeded accounts. Change it before showing the app to anyone. |
| `DEMO_LOGIN` | off | One-click role buttons. In production it also needs `DEMO_ACCESS_CODE`. |
| `AUTO_DRAFT_AGREEMENT` | off (on in Docker Compose) | Drafts the agreement from the standard fee as soon as the risk profile is signed. Off: an adviser sets the fee. |
| `PUBLIC_SIGNUP` | on | Clients may open an account themselves. |

## e-KYC

A new client verifies their identity in seven steps: details and consent, Aadhaar OTP, DigiLocker,
PAN and Aadhaar card photos, CKYC search, video verification, then review. Each step adds checks that fixed code
decides. Anything unclear goes to the compliance officer, who approves or rejects it with a note.

- **Real here:** the checks, Verhoeff validation of Aadhaar numbers, OTP expiry and attempt limits,
  OCR of both cards (Tesseract), face detection on the camera picture and face recognition against the
  photo on the card (OpenCV YuNet and SFace), and the review queue. All of it runs on this server.
- **Simulated:** UIDAI, DigiLocker, CKYC and the liveness score. When a card has no photo, as on the
  sample cards, the face match is simulated too. They need a KUA
  licence, DigiLocker partner registration and CKYC membership. The simulators only know three
  fictional test identities (Aadhaar numbers in the 9999 series), with specimen cards to upload.
- **Not stored:** the full Aadhaar number, the card photos and the camera frame. The face found on a
  card is kept encrypted only until the video check. Only the last four
  Aadhaar digits, an encrypted PAN and SHA-256 fingerprints of the images are kept.

Without an email server (`SMTP_HOST`), OTP texts and reset emails are shown on screen in a box
marked as the sandbox, so every flow can be completed.

## AI modes

| `LLM_PROVIDER` | Behaviour |
|---|---|
| `vllm` (used here) | Any self-hosted OpenAI-compatible endpoint, such as Ollama or vLLM. Free, and data stays on your machine. |
| `offline` | Deterministic fallbacks, used when no model is configured or reachable. All flows work; free text is matched by rules. |
| `anthropic` | Claude API (`claude-opus-5-5`). Optional, needs a paid key, and has not had a live test. Prompts leave your infrastructure, redacted first. |

Settings live in `backend/.env` (see `backend/.env.example`). With the default `auto`, a key selects
Claude, otherwise `VLLM_BASE_URL` selects the self-hosted model. The sidebar shows which mode is
running, and says so if the model cannot be reached. Docker Compose reaches Ollama on the host by itself.

Models write words, never numbers that matter: bands, tax, fees and every compliance check are fixed
code. Every note to a client passes a filter that rejects promised returns, invented amounts,
placeholders and a trade described against the wrong asset class. It falls back to a plain template if
the draft fails, and the adviser reads the result before it is published. Copilot answers must be backed
by the tool results and rulebook they cite.

To use Ollama, start it and pull the model:

```bash
ollama pull llama3.1:8b
```

Measure it with `scripts/llm_eval.py` and `scripts/llm_live_check.py`, run from `backend/`.

## Market data

Shares and ETFs are priced from NSE through `market-feed/` (an unofficial source, so it can stop
answering) and mutual funds from AMFI's daily NAVs. Times are shown in India time, with the date when the
price is not from today. When NSE does not answer, the app keeps the last real price and says so. The two
bonds and the AIF are fictional and simulated.

## Checks

```bash
cd backend && .venv/Scripts/python -m pytest -q
```

```bash
python scripts/smoke.py http://localhost:8000 --kong http://localhost:8181
```

The router tests need Linux or a machine that allows locally built binaries:

```bash
cd router && go test -race ./...
```

CI in `.github/workflows/ci.yml` runs all of these, plus Postgres, security scans and web builds.
Make each job a required check so that nothing merges past a failed compliance test.

## Before any real use

Sandboxed integrations need real licences and agreements, and a qualified compliance
professional must review the rule pack. See [spec decisions](docs/SPEC_DECISIONS.md).
