# Risk profiling and allocation bands: where everything comes from

## The short answer

SEBI does **not** publish a risk questionnaire, a scoring method or allocation percentages. It sets
**requirements** in the SEBI (Investment Advisers) Regulations, 2013, and every registered investment adviser
designs its own questionnaire and policy to meet them. So there is no official form to copy. Advisly cites the
**requirements**, and says plainly which parts it designed itself.

| Part | Source |
|---|---|
| Must profile risk before advising, and measure both ability and willingness to bear loss | SEBI IA Regulations, reg. 16 |
| Topics the profile must cover | Reg. 16(a) |
| Questionnaire must be fair, clear and not leading; tools fit for purpose | Reg. 16(c), 16(d) |
| Tell the client their profile; review it periodically | Reg. 16(e)–(f) |
| Advice must suit the profile; documented selection process | Reg. 17(a), 17(b) |
| Separate capacity and appetite scores; deterministic bands | Project blueprint, section 1.1 |
| "The lower of capacity and appetite decides" | Common industry practice, chosen by us |
| Wording of the 8 questions and their answers | **Written by us** |
| 0–4 points per answer, equal weights, 0–100 scale, 20-point cut-offs | **Chosen by us** |
| The five categories and their equity/debt/alternatives/cash bands | **Chosen by us** (illustrative house policy) |

None of the parts marked "by us" has been tested on real clients or approved by a compliance officer.

## What the regulation requires

From the SEBI (Investment Advisers) Regulations, 2013, as amended up to 2023. Paraphrased; read the official
text before relying on the exact wording.

**Regulation 16: Risk profiling.** An investment adviser shall:

- **(a)** obtain from the client the information needed to advise: age, investment objectives including how
  long they want to stay invested and the purpose, income, existing investments and assets, risk appetite or
  tolerance, and liabilities and borrowings;
- **(b)** have a process for assessing the risk the client is willing **and** able to take, including:
  (i) the client's capacity to absorb loss; (ii) whether the client is unwilling or unable to accept the risk
  of losing capital; (iii) interpreting the client's answers properly, without giving undue weight to any
  particular response;
- **(c)** make sure any tool used for risk profiling is fit for purpose, and identify and mitigate its
  limitations;
- **(d)** make sure questionnaires are fair, clear and not misleading, avoiding vague wording, double negatives,
  complex language and leading questions;
- **(e)–(f)** communicate the risk profile to the client once it is done, and update the client's information
  and the assessment periodically.

**Regulation 17: Suitability.** An investment adviser shall make sure that:

- **(a)** all investments advised are appropriate to the client's risk profile;
- **(b)** it has a documented process for selecting investments based on the client's objectives and financial
  situation;
- **(c)** it understands the nature and risks of the products it selects;
- **(d)** it has a reasonable basis to believe a recommendation meets the client's objectives, is a risk the
  client can bear, and is something the client has the experience and knowledge to understand;
- **(e)** a complex product is recommended only after a reasonable assessment that it suits the client's
  experience, knowledge, objectives, risk appetite and capacity to absorb loss.

These requirements were tightened by SEBI's December 2019 guidelines for investment advisers and are now
consolidated in SEBI's Master Circular for Investment Advisers. Check SEBI's site for the version in force.

## How each question maps to the regulation

| # | Question (our wording) | Scores | Regulation topic |
|---|---|---|---|
| 1 | When will you need most of this money? | Capacity | 16(a) holding period; 16(b)(i) capacity |
| 2 | How stable is your income over the next five years? | Capacity | 16(a) income; 16(b)(i) |
| 3 | How many months of expenses do you hold in easily available savings? | Capacity | 16(a) existing assets; 16(b)(i) |
| 4 | What share of your monthly income goes to loan repayments? | Capacity | 16(a) liabilities; 16(b)(i) |
| 5 | How many people depend on your income? | Capacity | 16(b)(i): obligations the income must meet |
| 6 | If your portfolio fell 20% in three months, what would you do? | Appetite | 16(a) risk tolerance; 16(b)(ii) |
| 7 | Which matters more to you: protecting or growing? | Appetite | 16(a) objectives and risk appetite |
| 8 | How much experience do you have with market-linked investments? | Appetite | 17(d) experience and knowledge |

Code: [backend/app/compliance/risk.py](../backend/app/compliance/risk.py). Bands:
[backend/app/compliance/rulepack.py](../backend/app/compliance/rulepack.py). The gatekeeper's `RISK_PROFILE` and
`SUITABILITY` checks now carry the reg. 16 and reg. 17(a) citations, so they show next to each gate result.

## How Advisly meets the other parts of reg. 16 and 17

| Requirement | Where |
|---|---|
| 16(a) age | Date of birth from e-KYC (not used in the score) |
| 16(a) income and liabilities in rupees, goals | Money plan (not used in the score) |
| 16(a) existing investments | Holdings (used for allocation, not the score) |
| 16(b)(iii) no undue weight to one answer | Every question carries equal weight; free-text answers are read back and the client taps to confirm |
| 16(c) tool fit for purpose | Scoring is fixed code, the same answers always give the same result, and the AI never scores. Limitations are listed below |
| 16(d) fair and clear wording | Plain questions, five ordered answers each. Not reviewed by a compliance officer |
| 16(e) profile communicated | The client sees the category, both scores and the bands, and signs the profile |
| 16(f) periodic update | Profile carries a review date (12 months in the rule pack); the gatekeeper blocks advice when it is overdue |
| 17(a) advice suits the profile | Gatekeeper `SUITABILITY` check; recommendation impact shows the bands before and after |
| 17(b) documented selection | This document, the rule pack and the recommendation's rationale, risks and assumptions, versioned at publication |

## Known gaps, to close before real use

1. **Not validated.** The questions, points, cut-offs and bands have not been tested on real client data or
   compared with any validated instrument.
2. **Not approved.** A compliance officer must review and sign off the questionnaire, the scoring and the band
   table as the firm's own policy (reg. 16(c), 17(b)).
3. **Age, income amount, goals and purpose are collected but do not affect the score.** A firm may decide some of
   them should, for example limiting equity for short-horizon goals.
4. **Equal weighting is a simplification.** Some firms weight loss reaction or horizon more heavily.
5. **Product complexity (17(e))** is not separately assessed; complex products such as AIFs are covered only by
   the bands and the AIF ticket-size check.

## Sources

- SEBI (Investment Advisers) Regulations, 2013, Gazette notification, on SEBI's website:
  https://www.sebi.gov.in/sebi_data/attachdocs/1358779330956.pdf
- Consolidated text as amended up to 2023 (secondary): https://www.legitquest.com/act/securities-and-exchange-board-of-india-investment-advisers-regulations-2013-amended-upto-2023/F850
- SEBI orders applying regulations 16 and 17, for example
  https://www.sebi.gov.in/sebi_data/attachdocs/1478864063285.pdf and
  https://www.sebi.gov.in/sebi_data/attachdocs/aug-2019/1565177025305.pdf
- Summary of the requirements (secondary): https://www.bcasonline.org/Referencer2016-17/Other%20Laws/sebi_investment_advisers_regulations_2013.html

The clause wording above was taken from the consolidated secondary text and SEBI's orders. The PDF on SEBI's
site could not be read automatically here, so confirm the exact wording against it.
