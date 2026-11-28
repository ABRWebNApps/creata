# Email verification + starter credits: setup checklist

Fixes list items 6a (no verification email arrives), 6b (users get in without
verifying) and 8 (new accounts get no free leads).

The code side is done. What follows is the part that can only be done in the
Supabase dashboard and the DNS zone for your sending domain.

## A. Send from your own domain (6a)

Supabase's built-in mailer is rate limited to a handful of messages per hour and
is not for production. Pick one provider and configure it under
**Authentication > Emails > SMTP Settings** in the Supabase dashboard:

| Provider | Free tier | SMTP host | Port |
| --- | --- | --- | --- |
| Resend | 3,000/month, 100/day | smtp.resend.com | 465 (SSL) or 587 |
| Brevo | 300/day | smtp-relay.brevo.com | 587 |
| SendGrid | 100/day | smtp.sendgrid.net | 587 |

Values to enter:

- Host, port and username from the provider above.
- Password: the provider's SMTP key (Resend: an API key; SendGrid: username is the
  literal string `apikey` and the password is the API key).
- Sender email: an address on a domain you own, e.g. `verify@creata.tech`.
- Sender name: `Creata`.

Then add these DNS records on the sending domain, or the mail will land in spam:

- **SPF**: `TXT @ v=spf1 include:_spf.<provider-domain> ~all` (Resend:
  `include:amazonses.com`; Brevo: `include:spf.brevo.com`; SendGrid:
  `include:sendgrid.net`). One SPF record per domain, never two.
- **DKIM**: the CNAME or TXT records the provider shows in its dashboard.
- **DMARC**: `TXT _dmarc v=DMARC1; p=none; rua=mailto:dmarc@creata.tech` to start,
  then tighten to `p=quarantine`.

## B. Confirm email must be ON (6b)

**Authentication > Providers > Email > Confirm email** must be enabled. If it is
off, Supabase hands out a session immediately at signup and no mail is ever sent.

Then check **Authentication > URL Configuration**:

- Site URL: `https://creata.tech`
- Redirect URLs must include `https://creata.tech/auth/callback` and the local
  dev equivalent (`http://localhost:3000/auth/callback`).

## C. Email templates

Under **Authentication > Email Templates**, the "Confirm signup" template should
link to `{{ .ConfirmationURL }}`. The code passes
`emailRedirectTo=/auth/callback?redirect_to=/onboarding`, so the confirmation
link must go through that callback for the redirect to be honoured.

## D. What the code now enforces

- `lib/auth-context.tsx`: a session whose address is not confirmed is signed out
  immediately, and `signUp` never leaves a live session behind. So even with
  "Confirm email" off, an unverified account cannot reach onboarding or the
  dashboard.
- `lib/require-verified.ts`: API routes reject unverified callers with 403
  (`leads`, `leads/save`, `leads/[id]`, `discover`, `osint/enrich`, `categories`).
- `supabase/migrations/14_email_verification_starter_credits.sql`: profile and
  starter credit are created in Postgres; the credit is granted only on
  `email_confirmed_at`, and existing affected accounts are repaired.

## E. Run the migration

Paste `supabase/migrations/14_email_verification_starter_credits.sql` into the
Supabase SQL editor and run it. It is idempotent and includes the one-time repair
for accounts that already signed up with nothing granted.
