"use client";
import Link from "next/link";
import { External, LegalPage, List, Mail, rupees, Section } from "@/components/legal";

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" version={(f) => f.terms_version} other={{ href: "/privacy/", label: "Privacy Notice" }}>
      {(f) => (
        <>
          <p>
            These terms cover your use of the Advisly website, desktop app, mobile app and API (together, &ldquo;the
            platform&rdquo;), provided by {f.firm.name}, SEBI-registered Investment Adviser {f.firm.sebi_reg_no} (&ldquo;we&rdquo;).
            By opening an account you agree to them and to our <Link prefetch={false} href="/privacy/" className="font-medium text-brand underline underline-offset-2">Privacy Notice</Link>.
          </p>

          <Section n={1} title="What your account is for">
            <p>
              Your account lets you become our advisory client and use the platform. You first verify your identity
              (KYC), complete your risk profile and sign an investment advisory agreement. We give no advice until that
              agreement is signed.
            </p>
            <p>
              The advisory agreement sets out the services and fees for your relationship with us. Where it differs from
              these terms, the agreement prevails.
            </p>
          </Section>

          <Section n={2} title="Who can open an account">
            <List items={[
              "An individual aged 18 or over, or a Hindu Undivided Family acting through its karta.",
              "One account per person. The information you give must be true and your own, including your PAN, Aadhaar and mobile number.",
              "We may refuse or close an account that fails identity checks, or where the law does not let us advise you.",
            ]} />
          </Section>

          <Section n={3} title="Keeping your account safe">
            <List items={[
              "Keep your password secret and do not share your account. Passwords need 8 to 128 characters with an uppercase letter, a lowercase letter, a number and a symbol.",
              "Five wrong passwords in a row lock the account for 15 minutes. Changing or resetting your password signs out every other session.",
              "We never ask for your password or a one-time code by phone, email or chat. Tell us at once if you think someone else has used your account.",
            ]} />
          </Section>

          <Section n={4} title="How our advice works">
            <List items={[
              "Our advice is non-discretionary. Nothing is bought or sold for you until you confirm it.",
              "We never hold your money or securities.",
              "Acting on our advice through us is optional and costs nothing extra. You may act through any broker or platform you choose. Mutual fund investments through us use direct plans only.",
              "We receive no commission from any product provider, and we keep advice separate from distribution for your whole family.",
              `Your risk profile guides all our advice. We review it at least every ${f.rules.risk_review_months} months, or sooner if your circumstances change.`,
            ]} />
          </Section>

          <Section n={5} title="Fees">
            <p>
              Your fee and how it is paid are set in your advisory agreement. For individual and HUF clients, fees across
              a family stay within SEBI&rsquo;s limits, currently {rupees(f.rules.fee_flat_cap_rupees)} a year on a fixed
              fee, or {f.rules.fee_aua_cap_pct}% a year of assets under advice. GST and other taxes are extra.
            </p>
            <p>
              Fees are paid only through banking channels, never in cash. If you end the relationship, we refund fees
              paid for the period not yet served, with no breakage charge.
            </p>
          </Section>

          <Section n={6} title="Artificial intelligence">
            <p>
              We use AI tools to help prepare our work, such as drafting proposals and summarising news. Regulatory
              limits, risk scores, allocations and tax figures are always calculated by fixed rules, never by AI.
            </p>
            <p>
              AI can be wrong. A qualified adviser reviews and approves every recommendation before it reaches you, and
              we remain fully responsible for the advice we give. Your advisory agreement lists each AI tool and what it
              is used for.
            </p>
          </Section>

          <Section n={7} title="Investment risk">
            <p>
              Investments in securities markets are subject to market risk. Read all related documents carefully before
              investing. Past performance does not guarantee future returns, and we promise no returns. Registration with
              SEBI does not guarantee our performance or assure returns to investors.
            </p>
          </Section>

          <Section n={8} title="Using the platform fairly">
            <p>You agree not to:</p>
            <List items={[
              "pretend to be someone else, or use another person's identity documents;",
              "try to get around security, rate limits or approval steps, or test for weaknesses without our written permission;",
              "copy data in bulk or scrape the platform; or",
              "share API keys. Each key works only for the tasks it was created for, and you are responsible for what is done with it.",
            ]} />
          </Section>

          <Section n={9} title="Messages we send you">
            <p>
              We send messages about your account by email and SMS, such as one-time codes, reset links, proposals waiting
              for you and regulatory notices. These are part of the service, so you cannot turn them off while your
              account is open. We send no marketing messages.
            </p>
          </Section>

          <Section n={10} title="Complaints">
            <List items={[
              <>Write to our grievance officer at <Mail to={f.firm.grievance_email} />. We reply within {f.rules.grievance_days} days.</>,
              <>If you are not satisfied, you can complain to SEBI through <External href="https://scores.sebi.gov.in">SCORES</External>.</>,
              <>If the complaint is still not resolved, you can seek online conciliation or arbitration through SEBI&rsquo;s <External href="https://smartodr.in">SMART ODR</External> portal.</>,
            ]} />
          </Section>

          <Section n={11} title="Ending your account">
            <p>
              You may end the advisory relationship and close your account at any time by writing to us. We may suspend
              or close an account that breaks these terms, fails identity checks, or must be closed by law. We will give
              you notice and our reasons unless the law prevents it.
            </p>
            <p>
              Closing your account does not delete the records we must keep by law. We keep records of our advisory
              relationship for {f.rules.record_retention_years} years, as SEBI requires.
            </p>
          </Section>

          <Section n={12} title="Changes to these terms">
            <p>
              If we change these terms, we will publish the new version here with a new version date. For changes that
              affect your rights, we will tell you in advance and ask you to accept again. We record which version you
              accepted and when.
            </p>
          </Section>

          <Section n={13} title="Governing law">
            <p>
              These terms are governed by the laws of India. Subject to the complaint routes in section 10, the courts of
              India have jurisdiction.
            </p>
          </Section>
        </>
      )}
    </LegalPage>
  );
}
