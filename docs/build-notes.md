# Build notes

What was decided while building, and what is still open. The brief is the
source of the requirements; this records how they were met.

## Done (build order steps 1 to 3, and the leave rules in the database)

- Supabase project `chromatic-portal` in London (eu-west-2), Chromatic organisation (Pro plan, daily backups).
- Sign-in settings: sign-up switched off (people are added by an admin), passwords at least 10 characters,
  leaked-password check on, site address `https://portal.chromaticmaterials.com`.
- Set-up and reset emails link to `/set-password?token_hash=…`; the page checks the link once, then asks
  for the password. Opening the email link alone (for example an email scanner) doesn't use it up.
- Tables, row-level security and storage buckets as in the brief's Data section. Checked by
  `supabase/tests/rules.test.sql` (staff can't see others' leave detail, payslips, addresses or sickness;
  managers never see payslips; archived people see nothing; signed-out visitors get nothing).
- Leave counting in the database: working days Monday to Friday, closure days skipped, half days,
  taken/booked/waiting/unpaid, carry-over that lapses after its use-by date, cover check, busy weeks,
  warn or stop.
- Server functions: `admin-users` (set-up/reset link, archive with sign-out, bring back, change email),
  `bank-holidays` (loads the Northern Ireland list from GOV.UK; new days default Closed, except the
  Spring and Summer bank holidays and 12 July, which default Open, matching the 2027 defaults).
- Screens: Sign in, Set your password, header with phone menu, Home (holiday left, your requests,
  waiting for you, next closure), Employees, Settings.

## Choices made where the brief left room

- Set-up links last 24 hours, not 7 days: Supabase Auth's links can't last longer than 24 hours.
  Waiting on Paul's decision (see open questions).
- "Keep me signed in" off: the session lasts until the tab is closed (browser session storage).
- Working days are Monday to Friday for everyone. Someone working fewer days has the same
  calendar, with a smaller allowance; which days they work isn't recorded.
- A request can't cross from one leave year into the next: staff send two requests.
- Leave requested more than 31 days in the past needs a manager.
- A request that takes someone's holiday below zero isn't blocked; the screen will show the
  negative "left after this" in red.
- Employees: Admin is a separate tick box under Portal access. Payroll-only access shows only for
  someone who already has it.
- The phone menu also lists Approvals, Employees and Settings for the people who can use them.

## Not done yet

- Step 4 screens: team calendar, My holidays, Request leave, Leave requests, Public holidays, sickness
  recording, and the leave emails. The database side is in place.
- Steps 5 to 8: 2026 import, payslips, documents, final 390 px / 1280 px pass.
- Chromatic's own email sender (custom SMTP). Until then Supabase's built-in sender is used, which is
  limited to a few emails an hour.
- The portal.chromaticmaterials.com address. The site is live at https://chromatic-portal.pages.dev
  (Cloudflare Pages project `chromatic-portal`, builds `main` only, no preview builds). Sign-in emails
  link to the pages.dev address for now: once the custom address works, set Supabase Auth's site URL
  back to https://portal.chromaticmaterials.com and add it to the Pages project's custom domains.
- Loading the bank holidays automatically each year (today it's the Load from GOV.UK button).
