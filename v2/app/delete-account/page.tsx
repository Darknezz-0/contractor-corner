import { HeadingIcon } from "@/components/heading-icon";
export default function DeleteAccountPage() {
  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: "2rem 1rem 4rem", lineHeight: 1.6 }}>
      <h1 className="page-title"><HeadingIcon icon="trash" />Delete your FieldNDesk account</h1>
      <p>You can delete your account inside FieldNDesk:</p>
      <ol>
        <li>Sign in at fieldndesk.com.</li>
        <li>Open <strong>Setup</strong>, then <strong>Help</strong>.</li>
        <li>Choose <strong>Delete account</strong>, type DELETE to confirm.</li>
      </ol>
      <p>
        If you own the business, deleting removes the business workspace and its
        jobs, customers, estimates, invoices, photos, and records, plus your login.
        If you are a team member, deleting removes your login and access; business
        records stay with the business.
      </p>
      <p>
        Some records may be kept where required for billing, security, or legal
        reasons. To request deletion without signing in, email{" "}
        <a href="mailto:support@fieldndesk.com">support@fieldndesk.com</a> from your
        account email address.
      </p>
    </main>
  );
}
