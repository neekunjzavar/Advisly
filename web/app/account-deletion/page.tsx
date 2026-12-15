"use client";
import { LegalPage, List, Mail, Section } from "@/components/legal";

/** The public page Google Play links to: how to have an Advisly account and its data deleted. */
export default function AccountDeletionPage() {
  return (
    <LegalPage title="Delete your account" version={(f) => f.privacy_version} other={{ href: "/privacy/", label: "Privacy Notice" }}>
      {(f) => (
        <>
          <p>
            This page explains how to ask {f.firm.name} to delete your Advisly account and the personal data that goes
            with it, whether you use the Advisly app or the website. The same account works for both.
          </p>

          <Section n={1} title="How to ask">
            <List items={[
              <>Email <Mail to={f.firm.privacy_email} /> from the email address registered on your account, with the subject &ldquo;Delete my account&rdquo;.</>,
              "Tell us your full name. We may ask you to confirm the request before we act on it, so that nobody else can close your account.",
              "We confirm when it is done, within 30 days of your request.",
            ]} />
          </Section>

          <Section n={2} title="What we delete">
            <List items={[
              "Your sign-in details: name, email, mobile number and password hash. You can no longer sign in.",
              "If you never became an advisory client: everything we hold about you, including identity check results and risk-profile answers.",
            ]} />
          </Section>

          <Section n={3} title="What we must keep, and for how long">
            <p>
              If you were an advisory client, SEBI requires us to keep the records of that relationship, including KYC,
              your signed risk profile and agreement, the advice we gave and the fees we charged, for{" "}
              {f.rules.record_retention_years} years after it ends. We keep them only for that purpose and delete them
              when the period is over. Entries in our tamper-evident audit log are kept for the same period.
            </p>
          </Section>

          <Section n={4} title="Deleting part of your data">
            <p>
              You can also ask us to delete or correct particular data without closing your account, or withdraw your
              consent, by writing to the same address. Our <a href="/privacy/" className="font-medium text-brand underline underline-offset-2">Privacy Notice</a>{" "}
              sets out all your rights.
            </p>
          </Section>
        </>
      )}
    </LegalPage>
  );
}
