"use client";
import Link from "next/link";
import { LegalPage, List, Mail, Section } from "@/components/legal";

function Row({ what, items, why }: { what: string; items: string; why: string }) {
  return (
    <div className="grid gap-1 border-t border-line py-3 sm:grid-cols-[140px_1fr] sm:gap-4">
      <dt className="font-medium text-ink">{what}</dt>
      <dd>
        <p>{items}</p>
        <p className="mt-1 text-ink-3"><span className="font-medium">Why:</span> {why}</p>
      </dd>
    </div>
  );
}

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Notice" version={(f) => f.privacy_version} other={{ href: "/terms/", label: "Terms of Service" }}>
      {(f) => (
        <>
          <p>
            This notice explains what personal data {f.firm.name} collects through Advisly, why, who sees it, how long we
            keep it and your rights under India&rsquo;s Digital Personal Data Protection Act, 2023. It sits alongside our{" "}
            <Link prefetch={false} href="/terms/" className="font-medium text-brand underline underline-offset-2">Terms of Service</Link>.
          </p>

          <Section n={1} title="Who is responsible">
            <p>
              {f.firm.name} is the Data Fiduciary for your personal data. For any question or request about it, write to
              our grievance officer for personal data at <Mail to={f.firm.privacy_email} />.
            </p>
          </Section>

          <Section n={2} title="What we collect and why">
            <dl className="text-sm">
                  <Row what="Account" items="Name, email, mobile number, account type, and your password stored only as a one-way hash."
                    why="To open your account, sign you in and contact you." />
                  <Row what="Identity (KYC)" items="Date of birth; PAN, stored encrypted; the last four digits of your Aadhaar only; the gender, city and state on your DigiLocker or CKYC record; and the result of each check."
                    why="SEBI and anti-money-laundering law require us to verify who you are before we advise you." />
                  <Row what="ID card photos" items="Read by OCR on our servers to check your details. We keep a fingerprint (SHA-256) of each image, not the image itself. If a face is found, an encrypted face template is kept only until your video check, then deleted."
                    why="To confirm the cards are yours and match the person on video." />
                  <Row what="Video check" items="A single camera picture is checked for one face and matched to your card. We keep the result, not the picture."
                    why="In-person verification required for KYC." />
                  <Row what="Risk profile" items="Your answers about income, goals, time horizon and attitude to risk, and the profile you signed."
                    why="SEBI requires our advice to suit your risk profile." />
                  <Row what="Financial" items="Holdings, transactions, tax lots, fees, and the proposals you confirmed or declined."
                    why="To give advice, calculate fees and keep the records SEBI requires." />
                  <Row what="Messages and complaints" items="Messages with your adviser, and any complaint you raise."
                    why="To serve you and to resolve complaints." />
                  <Row what="Security records" items="Sign-in times, failed sign-in counts, and an audit log of every action on your account. The network address used to open an account is held in memory for one hour to limit abuse, then discarded."
                    why="To protect your account and prove what happened, and when." />
            </dl>
            <p>We do not sell your data, we do not use it for advertising, and we do not use tracking cookies or analytics.</p>
          </Section>

          <Section n={3} title="Our lawful basis">
            <p>
              We process your data with the consent you give when you open your account, for the purposes listed above.
              Where a law requires us to process or keep data, such as SEBI&rsquo;s KYC and record-keeping rules or the
              Prevention of Money-laundering Act, 2002, we do so to comply with that law, as the Act allows.
            </p>
          </Section>

          <Section n={4} title="Artificial intelligence">
            <p>{f.ai.summary}</p>
            <p>
              Before any text reaches an AI model, we automatically mask PAN numbers, Aadhaar numbers, email addresses and
              phone numbers. AI never makes a decision about you on its own. Limits, scores and tax figures come from
              fixed rules, and an adviser approves every recommendation.
            </p>
          </Section>

          <Section n={5} title="Who we share it with">
            <List items={[
              "Identity services, only to verify you: UIDAI (Aadhaar one-time codes, through a licensed agency), DigiLocker, the PAN database, the Central KYC Registry and KYC registration agencies.",
              "SEBI, tax authorities, the Financial Intelligence Unit, courts and other authorities, when the law requires it.",
              "Service providers that host the platform and deliver our email and SMS, under contracts that let them use your data only for us.",
              f.ai.cross_border ? `${f.ai.where}, as the AI model provider described in section 4.` : "No outside AI company. Our AI model runs on our own servers.",
            ]} />
            {f.sandbox && (
              <p className="text-sm text-ink-3">
                In this sandbox, the identity services are simulators, and{" "}
                {f.email_delivery === "sandbox" ? "email and SMS are shown on screen instead of being sent" : "email is sent through the configured mail server"}.
              </p>
            )}
          </Section>

          <Section n={6} title="Where it is stored and how it is protected">
            <List items={[
              `Your data is stored in ${f.data_region}.`,
              "PAN and face templates are encrypted in the database. Passwords are stored only as salted one-way hashes.",
              "Staff see only what their role needs. Trades need both an adviser's approval and your confirmation.",
              "Every action is written to a tamper-evident audit log. Its fingerprints are lodged with an independent witness, so a later edit would be detected.",
            ]} />
          </Section>

          <Section n={7} title="How long we keep it">
            <List items={[
              `Records of our advisory relationship, including KYC, are kept for ${f.rules.record_retention_years} years after it ends, as SEBI requires, and then deleted.`,
              "If you open an account but never become a client, we delete your data once we no longer need it for those purposes or any legal obligation.",
              "Face templates are deleted straight after the video check. Password reset links stop working after 30 minutes.",
            ]} />
          </Section>

          <Section n={8} title="Your rights">
            <p>Under the Digital Personal Data Protection Act, 2023, you can:</p>
            <List items={[
              "get a summary of the personal data we hold about you, and of who we have shared it with;",
              "have inaccurate or incomplete data corrected or completed;",
              "have your data erased, except what the law requires us to keep;",
              "withdraw your consent at any time, as easily as you gave it. We will then stop advising you, but we will still keep the records the law requires;",
              "nominate someone to act for you if you die or cannot act yourself; and",
              "complain to us and get a response.",
            ]} />
            <p>
              Write to <Mail to={f.firm.privacy_email} /> from your registered email address. We reply within 30 days. If
              you are not satisfied with our response, you can complain to the Data Protection Board of India.
            </p>
            <p>
              To close your account and have your data erased, see{" "}
              <Link prefetch={false} href="/account-deletion/" className="font-medium text-brand underline underline-offset-2">Delete your account</Link>.
            </p>
          </Section>

          <Section n={9} title="Children">
            <p>The platform is not for anyone under 18, and we do not knowingly collect data about children.</p>
          </Section>

          <Section n={10} title="Data on your device">
            <p>
              The website keeps your sign-in token, name and role in your browser&rsquo;s local storage, so you stay signed
              in. Signing out removes them. We set no tracking cookies, and fonts load from our own server, not from a
              third party.
            </p>
          </Section>

          <Section n={11} title="Changes to this notice">
            <p>
              We will publish any change here with a new version date. If a change affects how we use your data, we will
              tell you first and ask for your consent again where the law requires. We record which version you accepted
              and when.
            </p>
          </Section>
        </>
      )}
    </LegalPage>
  );
}
