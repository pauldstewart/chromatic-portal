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
- Step 4 leave screens: Leave (Team month calendar with "In that day" counts, Year view, balances
  with Export to CSV for managers), My leave, Request leave (live day count, left after, cover
  check), Public holidays (taken/next, open bank holidays, a calendar file for phones), Leave requests
  for managers (approve, decline with a reason, cover, week at a glance, approved leave with Cancel,
  decided recently), and sickness recording for managers on the Leave page.

- Leave emails (Paul, 17 Dec 2026: Paul and Mick both approve leave; each one's own requests go to
  the other). A new request emails every active manager except the person asking (who, dates, days,
  cover); a decision emails the person (dates, decision, the reason if declined). Each email is
  queued in the database in the same step as the request or decision (migration `leave_emails`),
  and the `send-emails` server function sends the queue after each request or decision, retrying
  failures up to 5 times. No email carries notes, balances or pay.

## Choices made where the brief left room

- Set-up links last 24 hours, not 7 days: Supabase Auth's links can't last longer than 24 hours.
  Waiting on Paul's decision (see open questions).
- "Keep me signed in" off: the session lasts until the tab is closed (browser session storage).
- Working days are Monday to Friday for everyone. Someone working fewer days has the same
  calendar, with a smaller allowance; which days they work isn't recorded.
- A request can't cross from one leave year into the next: staff send two requests.
- Leave requested more than 31 days in the past needs a manager.
- A request that takes someone's holiday below zero isn't blocked; Request leave shows the
  negative "left after this" with a warning, and the manager decides.
- Team balances: managers and admins see everyone's; staff see only their own row (database rule,
  migration `team_balances_own_row`). Staff still see who is off on the team calendar, without
  sickness, notes or reasons.
- On a phone the team calendar is a list of the days when someone is off, closed or short.
- "Add to my phone's calendar" downloads a calendar file of the closure days for the year shown.
  A live calendar feed would need a public link per person; not built.
- The leave pages say "Public holidays" (as the phone menu does); the brief's naming question is still open.
- Sickness: recorded by managers for working days only (weekends and closure days skipped), full
  day or half day for a single day, with an optional note seen by managers only.
- Employees: Admin is a separate tick box under Portal access. Payroll-only access shows only for
  someone who already has it.
- The phone menu also lists Approvals, Employees and Settings for the people who can use them.

## Not done yet

- Turning the leave emails on: Chromatic's mail server details go in as the `send-emails` function's
  secrets (SMTP_HOST, SMTP_USER, SMTP_PASS, EMAIL_FROM, and SMTP_PORT if not 465). Supabase blocks
  ports 25 and 587, so the mail server must accept port 465. Until then emails wait in the queue;
  clear the queue of test emails before switching it on.
- A way for managers to add leave for someone else (for example leave more than 31 days back).
  Request leave tells staff to ask a manager, but there is no screen for it yet.
- Steps 5 to 8: 2026 import, payslips, documents, final 390 px / 1280 px pass.
- Chromatic's own email sender (custom SMTP). Until then Supabase's built-in sender is used, which is
  limited to a few emails an hour.
- The portal.chromaticmaterials.com address. The site is live at https://chromatic-portal.pages.dev
  (Cloudflare Pages project `chromatic-portal`, builds `main` only, no preview builds). Sign-in emails
  link to the pages.dev address for now: once the custom address works, set Supabase Auth's site URL
  back to https://portal.chromaticmaterials.com and add it to the Pages project's custom domains.
- Loading the bank holidays automatically each year (today it's the Load from GOV.UK button).
