# The adviser side

How advisers get access, how a client comes to have an adviser, and how advice moves from a draft to the
client's decision. Built on the existing sign-in, onboarding, holdings, gatekeeper, execution and audit code; no
second copy of any of them.

## The journey

1. **An adviser joins a firm** in one of two ways, and gets no access until the firm approves:
   - **Apply** (`/advisors/apply/`, or "New adviser? Apply" on the phone): name, work email, mobile, NISM Series X-A
     and X-B certificate numbers (required by SEBI IA Regulations, reg. 7; not checked with NISM in the sandbox),
     experience and a password. Until approved, signing in says the application is waiting. An administrator approves
     or rejects it on the Team page. **Demo:** with the synthetic data on (`DEMO_MODE`) there is no firm office, so the
     application is approved automatically after `DEMO_ADVISER_APPROVAL_SECONDS` (10), recorded in the ledger as
     `system:demo-firm-approval` and shown to the applicant as simulated.
   - **Invitation** from an administrator (Team page, `POST /v1/firm/invitations`).
   Public client sign-up only ever creates clients.
2. **The client chooses the adviser.** Advisers do not go looking for clients. A client starts without an adviser
   and sees every adviser at the firm (on the set-up screen while onboarding, then under My adviser): name, firm,
   SEBI registration, experience where known, and **how many clients each one advises right now**. The list is
   alphabetical, not ranked.
3. **The client asks one adviser.** The request carries an optional note and shows exactly what the adviser will
   see if they accept. A client has one open request at a time and can cancel it; while they have an adviser they
   must end that relationship before asking someone else.
4. **The adviser decides.** Client requests (and the dashboard) show who asked, their onboarding stage, category
   and note. Nothing private opens until the adviser accepts. Declining can carry a reason the client sees, and
   the client can then ask someone else.
5. **Both sides see it.** The client gets My adviser; the adviser gets the client in My clients, and their
   client count goes up by one in the list other clients see.
6. **The adviser reviews and publishes.** The workspace shows onboarding, a KYC summary (status and open checks,
   no documents), the signed risk profile and scores, agreement status, money plan and goals, holdings,
   allocation, drift, alerts, prerequisites with how to resolve each, and prior recommendations. System proposals
   and the adviser's own baskets are private drafts. Publishing requires a rationale, records who published and
   when, stores an immutable version with a SHA-256 fingerprint, and places no trade.
7. **The client responds** in the Advice inbox: approve, decline, or ask a question. Approval goes through the
   existing confirmation endpoint, so every gatekeeper check runs again at that moment.
8. **Ending the relationship** (client, adviser or administrator) removes the adviser's access at once and
   withdraws their unpublished drafts. The client keeps every recommendation published to them; one from a
   former adviser can no longer be acted on.

## Where access is enforced

| Rule | Enforced in |
|---|---|
| Advisers read a client's private data only while their assignment is active | `security.get_client_scoped` (every client route goes through it), `api/workflows.scoped_proposal`, `/clients`, `/proposals`, `/dashboard`, tax scan, and the copilot's tools (`agents/copilot.py`, scoped by a context variable) |
| Another firm's client is invisible (404, never 403) | `get_client_scoped`, assignment and request lookups |
| One active adviser per client | Partial unique index `uq_assignment_active`; acceptance also locks the client row on PostgreSQL and turns an `IntegrityError` into 409 |
| A client acts only on their own recommendations | `scoped_proposal` returns 404 for anything else; unpublished drafts are 404 to the client |
| Compliance and admins keep firm-wide oversight | Same checks, by role |
| Public sign-up never grants staff access | `/auth/signup` always creates `role="client"`; staff come from `/auth/invitations/accept` |
| Client vs Advisor sign-in pages | `portal` on `/auth/login`: a client on the Advisor page (or staff on the Client page) is told which page to use and is not signed in |

## Sessions and resuming work

- **Web:** the session is an HttpOnly, SameSite=Lax cookie (Secure when `ENV=production`). No token is
  readable by scripts or kept in browser storage; only the signed-in name and role are cached to draw the menu.
  Cookie-authenticated changes must carry `X-Magellan-CSRF: 1`, which another site cannot add. The shell asks
  `/me` before choosing a screen, and after sign-in returns to the screen the person was on (`?next=`, same-site
  paths only) if their role may see it; the server still checks the record.
- **Client and adviser side by side:** a browser can hold a client session and a staff session at once, in
  separate cookies (`mgl_client_session`, `mgl_staff_session`). Each request says which it means with
  `X-Magellan-Session`, decided by the screen (client screens vs adviser screens; shared screens use the tab's);
  a cookie is accepted only for its own kind of account, and signing out of one leaves the other signed in.
  Assignment, advice and dashboard screens refresh every 4 seconds (and when the window regains focus), so a
  client window and an adviser window stay in step without reloading.
- **Desktop and phone:** bearer token. The phone keeps it in the device keychain (SecureStore), checks it with
  `/me` on every launch, and reopens the last screen (screen names and ids only, per user, cleared on sign-out).
  A screen whose access has ended shows "You do not have access", never cached data.
- **OTP:** only a keyed hash of the code is stored. The SMS outbox keeps the message with the code masked, and the
  code is not in the session, the audit trail or any log. After a refresh the same challenge reopens with the
  server's expiry and resend countdowns; an expired challenge offers a new code.
- **Drafts:** recommendation edits autosave about a second after typing stops (Saving / Saved / Save failed) to
  `PUT /v1/drafts`, scoped to the author and one client record. The saved section is reopened and focused.
  Restoring never publishes, submits or trades. Reading a draft re-checks access; publishing deletes it.

## Notifications

Push text never names a client or shows holdings, amounts or identity details, because lock screens are public:
"A client asked you to be their adviser", "Your adviser accepted", "New advice from your adviser", "A client asked a
question", and so on.
The app opens the right screen from the notification's data.

## API added

| Method and path | Who | What |
|---|---|---|
| `GET /v1/advisers` | client | The firm's advisers, each with how many clients they advise now |
| `POST /v1/advisers/{id}/request`, `POST /v1/assignments/{id}/cancel` | client | Ask an adviser, cancel the request |
| `GET /v1/me/advisor` | client | Current adviser, the request waiting, recent declines, past advisers |
| `GET /v1/advisor/requests`, `POST /v1/assignments/{id}/accept`, `…/decline` | adviser | Client requests, accept, decline with a reason |
| `POST /v1/assignments/{id}/end` | client, adviser, admin | End a relationship |
| `GET /v1/clients/{id}/assignments` | client, compliance, admin | Assignment history |
| `GET /v1/advisor/dashboard`, `GET /v1/advisor/clients`, `GET /v1/advisor/clients/{id}/workspace` | adviser | Dashboard, My clients, workspace |
| `POST /v1/advisor/clients/{id}/recommendations`, `PATCH /v1/recommendations/{id}` | adviser | Create and edit drafts |
| `GET /v1/recommendations/{id}`, `…/impact`, `POST …/publish`, `POST …/revise`, `POST …/messages` | adviser, client | Read, estimate, publish, revise, questions |
| `GET /v1/advisor/recommendations?state=`, `GET /v1/me/advice` | adviser, client | Lists |
| `GET /v1/instruments/search` | adviser | Find an investment for a trade |
| `PUT/GET/DELETE /v1/drafts` | adviser | Autosaved drafts |
| `POST/GET/DELETE /v1/firm/invitations`, `GET /v1/auth/invitations/{token}`, `POST /v1/auth/invitations/accept` | admin, public | Staff invitations |
| `POST /v1/auth/logout` | anyone | Clears the session cookie |

`POST /v1/proposals/{id}/approve` still works and now publishes (with a system rationale if none was written).

New tables: `advisory_assignments`, `recommendation_versions`, `recommendation_messages`,
`staff_invitations`, `drafts`. New `proposals` columns: `origin`, `created_by`, `rationale`, `risks`,
`assumptions`, `version`, `published_at`, `client_response` (added to existing databases at start-up).

Audit events: `assignment.requested|withdrawn|accepted|declined|ended|created_in_person|carried_over`,
`recommendation.drafted|published|withdrawn_for_revision|message`, `staff.invited|invitation_revoked|joined`.
Messages are recorded by SHA-256 only.

## Blueprint mapping

Where the risk questions, scores and bands come from (SEBI reg. 16 and 17, and what we designed ourselves): see [RISK_PROFILING.md](RISK_PROFILING.md).

| Blueprint item (IDs from `FULL_AUDIT_2026-11-14.md`) | What this adds |
|---|---|
| Overall model: agents draft, a registered adviser approves, the client confirms | Agent proposals become private drafts that an assigned adviser reviews, explains and publishes; the client approves through the existing single-tap path |
| R02 signed readiness gate respected on every advice path | Workspace prerequisites come from the same checks; client approval re-runs the gatekeeper |
| R04 baskets and drift | Adviser-built baskets, before/after allocation against the signed bands, drift flags on the dashboard |
| R06 tax awareness | Impact estimate uses oldest-lot-first sells, surcharge and cess, plus exit loads, all labelled as estimates |
| R07 single-tap confirmation | Unchanged path; also refuses advice from an adviser who no longer serves the client |
| R08 segregation | Shown as a prerequisite; still enforced by the gate |
| R10 immutable audit | Every assignment and publication event in the ledger; each published version stored with its fingerprint, publisher and time |

## Simulated, as before

UIDAI, DigiLocker, CKYC, video IPV, Aadhaar eSign, execution venues, SMS and email (shown in a sandbox mailbox
when no SMTP server is set). Push uses Expo's service.

## Open items

- **Existing relationships were carried over without the client's consent.** On first start, each client who
  already had `adviser_id` (including everyone the old sign-up auto-assigned) got an active assignment, marked
  `assignment.carried_over` in the ledger. A real deployment should ask those clients to confirm.
- **An adviser who adds a client in person** serves that client immediately (`assignment.created_in_person`);
  there is no client-side confirmation step for that path yet.
- **Clients are not emailed or texted** about requests or advice; they get push and in-app notices only.
- **Mobile request note:** advisers can add a note to a request on the web, not yet on the phone.
- **Client-note drafts:** the drafts API accepts `kind="client_note"`, but no screen uses it yet.
- **Secure cookie over plain HTTP on a LAN address:** with `ENV=production` the cookie is Secure, so the web app
  keeps its session on `https://` or `http://localhost` only. The phone uses tokens and is unaffected.
- **Concurrency:** the row lock applies on PostgreSQL; on SQLite (tests) the unique index alone prevents a
  second active adviser.
- **Copilot and research** are scoped for advisers, but other firm-wide agent screens (Agents, Compliance, Fees,
  Audit) are simply hidden from advisers in the web menu; their APIs remain staff-wide as before.
- Earlier audit findings F01–F14 are unchanged by this work.

## Development accounts

Created on start-up only when the synthetic demo data is on (`DEMO_MODE`) and not under tests:

| Account | Role | Notes |
|---|---|---|
| `adviser@northstar.test` | Adviser, Northstar | Serves the seeded active clients |
| `rahul@northstar.test` | Adviser, Northstar | No clients; use to compete for a client |
| `adviser@meridian.test` | Adviser, another firm | Cannot see any Northstar client |
| `admin@northstar.test`, `compliance@northstar.test` | Admin, compliance | Firm-wide |
| `meera@northstar.test` | Client, no adviser | Sample client who can sign in |
| Arnav Desai | Client, no adviser | Sample client with no login |

All use the seeded demo password (`DEMO_PASSWORD`, see `backend/app/config.py`).

## Compliance for the adviser's own clients

An adviser works with fees, the audit ledger and grievances for the clients who accepted them, on web
(menu group **Compliance**) and on the phone (dashboard card **Compliance**). The firm-wide screens and
endpoints (`/fees/families`, `/invoices`, `/audit/*`, `/grievances`, `/alerts`) are for admin and compliance only.

| Screen | Web | API |
| --- | --- | --- |
| Fees | `/advisor/fees/` | `GET /v1/advisor/fees`, `POST /v1/advisor/fees/run` |
| Audit ledger | `/advisor/audit/` | `GET /v1/advisor/audit/events`, `POST /v1/advisor/audit/verify`, `GET /v1/advisor/clients/{id}/audit/export` |
| Grievances | `/advisor/grievances/` | `GET /v1/advisor/grievances`, `POST /v1/advisor/grievances/sync`, `POST /v1/grievances/{id}/file-atr` |

- Billing raises the quarter's invoice for the adviser's clients only, still checked against the whole family's limit.
- The audit view holds entries whose subject is the client, their proposals, their complaints or an agent run on any
  of those, plus the adviser's own actions. Verification recomputes the firm's whole chain.
- SCORES is a sandbox. On an adviser's sync the simulated complaint names one of their clients in turn.
  A colleague cannot file the report. Collections are not implemented: an invoice carries a sandbox payment reference only.
