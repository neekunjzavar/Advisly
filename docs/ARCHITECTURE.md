# Architecture

## The rule that shapes everything

**Models read and write language. Code decides.**

An LLM can hold the risk conversation, read a filing or draft a note. It never produces a
risk score, a fee limit, a tax figure or a clearance. Those come from plain code in
`backend/app/compliance/` and `agents/gatekeeper.py`, where every limit is versioned data with
a citation. A misbehaving or hijacked model can therefore produce a bad sentence, but it cannot
produce a bad regulated outcome, and an adviser and client stand between any sentence and a trade.

## Path of a trade

```
Research + drift agents ──▶ Proposal                       (agents propose)
                              │ adviser approves           (human 1)
                              ▼
                          Client confirms                  (human 2, one tap)
                              │
                              ▼
                     Gatekeeper: 13 hard checks ──fail──▶ Blocked, nothing moves
                              │ pass
                              ▼ HMAC-signed clearance over the exact basket
                     Go router verifies independently ──tampered──▶ 403
                              │
                              ▼
                     Venues (BSE StAR MF, NMF II, MFU, brokers: sandbox)
```

The router shares no code with the agents. It can verify a clearance but holds no path to create
one for a changed basket: altering one rupee breaks the digest. API keys cannot approve, confirm or
execute at all. A retried basket returns its first acknowledgement, so it cannot execute twice.

## Agents

| Module | Agent | May act alone? | Fixed-rule core |
|---|---|---|---|
| Orchestration | Supervisor (LangGraph) | Yes, produces proposals only | State graph |
| Onboarding | e-KYC | Sends failures to a person | Format, date and name matching |
| Onboarding | SEBI Risk Profiling | Client signs | Scores and bands |
| Onboarding | Agreement & Mandate | Client signs | Legal template, fee validation |
| Advisory | Rebalancing | Adviser approves | Drift and lot-selection maths |
| Advisory | Research & Valuation | Yes | Indicators, bounded news effect |
| Advisory | Tax-Loss Harvesting | Adviser approves | Set-off rules |
| Advisory | Client Communications | Adviser approves | Claims and quality filters |
| Advisory | Adviser Copilot | Read-only | Firm-scoped tools |
| Execution | Order Routing | Client signs | Clearance and venue choice |
| Execution | Segregation Gatekeeper | Hard gate | All of it |
| Compliance | Fee Cap & Billing | Yes | Integer paise arithmetic |
| Compliance | Immutable Audit Logging | Yes | Hash chain, Merkle checkpoints |
| Compliance | SCORES Grievance | Human files the ATR | 21-day clock |
| Compliance | Compliance Sentinel | Yes | Obligation checks |

## e-KYC

```
details + consent ─▶ Aadhaar OTP ─▶ DigiLocker ─▶ PAN card OCR ─▶ CKYC ─▶ video IPV ─▶ review
                      (UIDAI)       (PAN record)   (Tesseract)                          │
                                                                    all pass ─▶ verified, onboarding moves on
                                                                    any unclear ─▶ compliance decides, with a note
```

State lives in `kyc_sessions`, so a client can leave and come back. Steps cannot be skipped. OTPs
are stored as keyed hashes, expire after 10 minutes and allow five tries; uploads allow three. The
OCR result is parsed by fixed rules, which undo common misreads such as O for 0. A model does not
decide any identity check.

## Durable onboarding (Temporal)

Every onboarding is also a Temporal workflow, `onboarding-<client id>`. After each committed step
the app signals it. If a client is quiet for two days, the workflow sends a reminder; after three,
it raises an alert for the adviser. Signals are sent only after the database commits, so the two
never disagree, and if Temporal is down, onboarding carries on without it.

## Market data and memory

Prices are real wherever there is a public source. Shares and ETFs (including the gold and Bharat Bond
ETFs) take NSE's latest traded price every 20 seconds while the market is open, through the `market-feed`
service (the open-source stock-nse-india package, which reads nseindia.com: unofficial, and NSE can block
it). Any of NSE's ~2,600 listed stocks and ~360 ETFs can be searched and added as a holding: it is tracked
from then on, with a year of real history. Mutual funds take AMFI's daily NAV, with past NAVs from
mfapi.in. The one AIF has no public price, so its NAV is declared and never moves. Nothing is simulated
once the feeds are configured; when NSE does not answer, the last real price stays, with its time. The
research agent reads real NSE filings (corporate actions, board meetings) for listed holdings. Trades are sized as the
market sizes them (`app/trading.py`): shares and ETFs in whole shares, so a basket line reads "buy 46 shares
at Rs 1,084.50" and the fill is shares x the fill price; mutual funds for a rupee amount, with units allotted
at the NAV. The rebalancing and tax-harvesting agents, the adviser's draft editor, declared holdings, the
compliance gate and the order router all use the same rule. A holding bought before the year of history kept on
file is costed at that day's real price, looked up when it is entered: NSE's close for shares (as traded then,
not adjusted for later bonuses or splits, so the client is asked for the contract-note price on purchases
over three years old) and AMFI's NAV for funds (from April 2006; direct plans from January 2013). Valuations, drift,
the gatekeeper and fills all read the current price. Long-term memory holds the rulebook and what agents learn about each client: signed
risk profiles, agreements, confirmed proposals and identity checks. It is embedded by a real model,
searched with pgvector, and recalled by the Copilot's `client_history` tool.

## Audit ledger

Each event's hash covers the previous hash and its own canonical contents. Three layers:

1. **Triggers** make the database reject `UPDATE` and `DELETE`.
2. **The chain** exposes any change by someone who disables the triggers, and locates it.
3. **Merkle checkpoints** expose a rewrite of the whole chain, because each root is also recorded
   outside the database: by the independent witness service (`app/witness.py`), which chains and signs
   every root with its own Ed25519 key, or in S3 with Object Lock in COMPLIANCE mode on AWS. **Check
   outside record** on the Audit page compares the two and names any checkpoint that was rewritten.

Events are written in the same transaction as the change they describe. PAN and Aadhaar patterns
are scrubbed before hashing.

## AI safeguards, and why they exist

Testing on a real model (`llama3.1:8b` through Ollama) exposed failures that mocks could not, and an
injection attempt once raised a client's score. "I'd panic and pull everything out" was read as
`hold`. The response was not only to improve accuracy, because some misreadings will always remain.
The design now means a misreading cannot reach a score on its own:

- **Model readings are suggestions.** If only a model could interpret a reply, nothing is recorded.
  The chat shows the reading as a highlighted option, and the client's tap is what counts.
- **Code reads what code can.** Years, months, percentages, head counts and "never" are parsed
  deterministically and never reach a model.
- **Attacks stop before the model.** Text giving orders is refused by a filter and logged. Questions,
  requests and filler are simply asked again, because that costs little.
- **Questions are fixed.** Regulated questions are asked word for word. A model once rephrased one
  with its own guess, so models no longer write them.
- **Read-back.** Every answer is said back at once and listed before sign-off, with a redo option.
- **Numbers are checked.** Rupee amounts in client notes and Copilot answers must exist in the source
  data, and the sign-off explanation must match the computed scores. Otherwise a template is used.
- **Required tools always run.** A model can add Copilot tools but cannot skip a needed one.
- **Quality gate.** Drafts with placeholders, preambles or the wrong addressee fall back to a template.
- **Cautious scoring.** A keyword read of bad news overrides a blander model read.
- **Repeatable.** Self-hosted calls use temperature 0 and a fixed seed.
- **Narrow writing.** A model does not write the risk explanation the client signs, or the findings in an ATR.
  It only restates the complaint, in one checked sentence. Required client wording is added by code.
- **Outage handling.** A connection failure or timeout pauses model calls for 45 seconds, so one stalled
  model delays one request rather than every request.

The filter is pattern-based, so a sufficiently novel injection can pass it. That reading is then
still only a suggestion for the client to confirm. Evaluate on your chosen production model.

## Tenancy and data protection

Every owned row has `firm_id`, and records from other firms look like a 404. PAN is encrypted, with
a keyed hash for duplicate checks. Only the last four Aadhaar digits are stored, and uploaded ID
images are not kept. Prompts are redacted before reaching any model, but **an ID image cannot be
redacted**, so use the `vllm` provider for real document reading.

## Known gaps for production

- No database migrations yet (Alembic); schema is created at startup.
- No MFA or SSO yet. Session tokens sit in browser storage; an httpOnly cookie would be safer.
- Email verification at sign-up is not built, and SMS goes nowhere: the OTP provider is simulated.
- UIDAI, DigiLocker, CKYC and video liveness are simulators; see `docs/SPEC_DECISIONS.md`.
- The rate limiter and router idempotency store are in-memory, so each is per-process. Back them
  with Redis and a table before running more than one replica.
- Webhooks are fire-and-forget, with no retry queue.

## Broker connection (Angel One)

A client can connect their own Angel One account on **Your investments** (web) or **Investments** (mobile). They
sign in on Angel One's own Publisher login page; Angel One returns a session token to
`/v1/broker/angelone/callback`, tied to the client by a one-time state value, and the token is stored encrypted.
Advisly never sees the client's MPIN or OTP. While connected, the client's holdings come from Angel One
(`getAllHolding` plus today's delivery buys from `getPosition`) and their cash from `getRMS`; holdings they had
entered by hand are set aside, not deleted, and come back if they disconnect. Synced holdings are priced live from
NSE like every other holding. Angel One gives an average price, not each purchase date, so the sync day stands in
until the client confirms it. Sessions end at midnight India time. The connection is read-only: API orders need a
static IP registered with Angel One, which a shared host does not have, so baskets still execute through the
platform's router. Code: `backend/app/brokers/`, `backend/app/api/brokers.py`; tests run against a stand-in with
Angel One's response shapes. Switched on by `ANGELONE_API_KEY` (a Publisher key); without it the card says the
option is not available. Clients who do not connect are unaffected.

