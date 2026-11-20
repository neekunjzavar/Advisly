# How Advisly was built

The blueprint asks for development that is as AI-automated as possible (section 3): a blueprint
engine that feeds schemas, OpenAPI and rulebooks into code generation, autonomous coding agents,
and CI that tests against simulated brokers and blocks bad merges. This page shows how each was
done, and what was left to people.

## 1. Autonomous coding agent

The code in this repository was written by an autonomous AI coding agent, **Claude Code**
(Anthropic), working from the blueprint PDF. The developer set direction, made the decisions the
agent raised (roles, regulatory deviations, what to simulate), and reviewed results. The agent:

- read the blueprint and turned each requirement into code, tests and documentation;
- ran the test suites, the production builds and the Docker stack itself, and fixed what failed;
- drove the finished app in a browser to check each user journey end to end;
- recorded every deviation from the blueprint, with its reason, in [SPEC_DECISIONS.md](SPEC_DECISIONS.md).

Claude Code is in the same class of tool the blueprint names (Aider, Devin): an agent that edits
files, runs commands and iterates on test results without a person writing the code.

## 2. Blueprint engine: code generated from the contract

The platform's rules and interfaces are written once, as data and typed definitions, and other code
is generated or checked from them.

| Source of truth | What is generated or checked from it |
|---|---|
| FastAPI routes and Pydantic models | `backend/openapi.json`, the OpenAPI 3.1 contract, and `web/lib/api-types.ts`, TypeScript types for every request body, by [scripts/codegen.py](../scripts/codegen.py). The web client's sign-up and e-KYC requests are typed from it. |
| Rule packs ([rulepack.py](../backend/app/compliance/rulepack.py)) | Fee caps, advance-fee limits, retention, grievance deadlines and tax rates. The Terms of Service and Privacy Notice read their numbers from the same pack through `GET /v1/legal`. |
| Agent roster ([base.py](../backend/app/agents/base.py)) | The AI disclosure clause in every advisory agreement, and the Agents page. |

After changing an API route or model, run:

```bash
python scripts/codegen.py
```

CI runs the same script with `--check` and fails if the committed contract or types are out of date.

## 3. Validation gates in CI

[.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every push and pull request:

| Job | What it proves |
|---|---|
| Compliance rules | The regulatory rule tests: fee caps, tax, segregation, suitability |
| Backend | Lint, then the full suite on PostgreSQL 16 against the **real Go execution router** and simulated broker venues, with at least 80% coverage |
| Router | `gofmt`, `go vet`, and Go tests with the race detector |
| Web | Type check and the production static build |
| Mobile | Type check and a full bundle of the React Native app |
| Desktop | Syntax check, and a guard that the renderer stays isolated from Node |
| API contract | The OpenAPI schema and web types match the code |
| Security scan | Bandit on the backend, `pip-audit` on dependencies, and a search for leaked keys |

To make these gates block merges, turn on branch protection for `main` on GitHub
(**Settings → Branches → Add rule**, require the checks above). That is a repository setting, not
something a workflow file can switch on.

## What people still do

- Decide anything regulatory: deviations from the blueprint, rule-pack values, legal wording.
- Approve every proposal and sign every agreement in the product itself; agents never act alone on money.
- Review the agent's changes before they are merged.
