# Build notes

What was decided while building, and what is still open. The brief is the
source of the requirements; this records how they were met.

## Done (build order steps 1 to 3, and the leave rules in the database)

- Supabase project `chromatic-portal` in London (eu-west-2), Chromatic organisation (Pro plan, daily backups).
- Sign-in settings: sign-up switched off (people are added by an admin), passwords at least 10 characters,
  leaked-password check on, site address `https://portal.chromaticmaterials.com`.
- No email (Paul, 17 Dec 2026: "we don't need to send emails out"). The portal sends nothing.
  Set-up and reset links are made by an admin on Edit employee (Make set-up link / Make reset link)
  and shown as a QR code to scan, with Copy link. Each link opens `/set-password?token_hash=…`,
  works once, for 24 hours, and making a new one cancels the last (every link is a Supabase
  "recovery" link; the sign-in account is created already confirmed, with no password). Making a
  link is recorded in the audit log. "Forgot password?" tells people to ask an admin for a new link.
  The email address is still what people sign in with.
- Tables, row-level security and storage buckets as in the brief's Data section. Checked by
  `supabase/tests/rules.test.sql` (staff can't see others' leave detail, payslips, addresses or sickness;
  managers never see payslips; archived people see nothing; signed-out visitors get nothing).
- Leave counting in the database: working days Monday to Friday, closure days skipped, half days,
  taken/booked/waiting/unpaid, carry-over that lapses after its use-by date, cover check, busy weeks,
  warn or stop.
- Server functions: `admin-users` (make a set-up/reset link, archive with sign-out, bring back, change email),
  `bank-holidays` (loads the Northern Ireland list from GOV.UK; new days default Closed, except the
  Spring and Summer bank holidays and 12 July, which default Open, matching the 2027 defaults).
- Screens: Sign in, Set your password, header with phone menu, Home (holiday left, your requests,
  waiting for you, next closure), Employees, Settings.
- Step 4 leave screens: Leave (Team month calendar with "In that day" counts, Year view, balances
  with Export to CSV for managers), My leave, Request leave (live day count, left after, cover
  check), Public holidays (taken/next, open bank holidays, a calendar file for phones), Leave requests
  for managers (approve, decline with a reason, cover, week at a glance, approved leave with Cancel,
  decided recently), and sickness recording for managers on the Leave page.

- No 2026 import (Paul, 17 Dec 2026): nothing comes over from the Holidays sheet. Everyone starts
  2027 fresh, with no 2026 history and no days carried over. The sheet stays as the record of 2026.
- Approvers (Paul, 17 Dec 2026): Paul and Mick both approve leave; each one's own requests go to the
  other (any manager decides, never their own request).
- Instead of leave emails: managers see waiting requests in the Approvals count and on Home; the
  person sees decisions on My leave, and a decline from the last 14 days with its reason on Home.
  (An email queue was added in `leave_emails` and removed again in `remove_leave_emails`.)

- Step 6 payslips and P60s (migration `payslip_files`, server function `payslip-file`):
  - Payslips page for everyone: their own payslips by tax year (View, Download PDF, a New mark
    until first opened), Year-end forms (P60), and a Private to you note. Home shows "Your
    December payslip is ready" until it's opened. No figures anywhere.
  - Upload payslips (payroll only, `/payslips/upload`): pick Payslips or P60s and the month or tax
    year, drop the PDFs, check each with Preview, then Send. Payroll's PDFs carry names, not
    employee numbers (Paul, 17 Dec 2026), so each file is matched by the person's first and last name
    in the file name, in any order and with any separators ("Stewart, Paul", "paul_stewart").
    Numbers in a named file are taken as dates. An employee number is used only when no name is
    found, or to tell apart two people with the same name. A file with no match, an unknown number, a second file for the same
    person, or someone who already has one for that month is kept back until payroll picks the
    person or removes it. Sent ones are listed by month with opened N of M, View and Pull back.
  - Files only open through `payslip-file`: it checks the person asking (the person it was sent to,
    or payroll), writes the view or download to the audit log first (no log, no link), and returns
    a link that runs out after 60 seconds. Downloads are named `Payslip 2026-12.pdf` or
    `P60 2025-2026.pdf`. No one, payroll included, reads payslip files from storage directly; payroll
    can only see or remove a file not yet attached to a payslip (left by a failed upload).
  - A sent payslip is never deleted or moved to someone else: it's pulled back (recorded with who and
    when), and the right one can then be sent. One live payslip per person per month, one P60 per
    tax year. Sending and pulling back are in the audit log; the uploader is the signed-in person.

- Step 7 documents (migration `documents`):
  - Documents page: Company documents (open, download, and Read and confirm: opening the document
    shows I've read it, which records the confirmation), My documents (certificates show when they
    run out), and for managers a Who's read panel for each document that asks for it, and Staff
    documents for one person at a time.
  - Upload a document: staff file their own certificate, fit note or other paper. Managers also add
    company documents (handbook, policy, training, other; Managers only; Ask everyone to read and
    confirm, with an optional confirm-by date) and file contracts, certificates, fit notes or
    other papers for anyone. PDF, JPG, PNG, HEIC or Word, up to 25 MB.
  - Instead of document emails, Home shows each person what they still have to read and confirm,
    and certificates running out within two months (`CERT_WARN_DAYS`) or already run out: their
    own, and for managers everyone's. "Remind who hasn't" on the design isn't needed: everyone who
    hasn't confirmed sees it on Home until they do.
  - Fit notes are seen only by managers and the person. Managers remove documents; a removed one
    stays on record for managers but nobody else can see or open it. A document can't be moved to
    someone else or pointed at another file afterwards. The uploader is the signed-in person.
    Uploads, changes, removals and confirmations are in the audit log.
  - Files open through links that run out after 60 seconds, made in the browser; storage makes one
    only if the row rules let that person see the document. Opening a document isn't logged (the
    brief asks for that for payslips only).
  - The design's "Health and safety" type isn't one of the document types in the brief's data
    section, so such documents go in as Policy.

- Step 8, final 390 px / 1280 px pass (17 Dec 2026): every screen checked at both widths, as a
  manager/payroll/admin and as staff. No page is wider than the screen, no page errors, and staff
  are sent back to Home from manager and admin pages. Fixed in the pass: Home is two columns (holiday
  and documents; then waiting for you, payslips and next closure) so no card stretches across the
  page on its own; small stand-alone links and link buttons have a 32 px tap area; link buttons wrap
  long names instead of widening a table; a list value that wraps stays on the right; the phone
  menu says My leave, like the tab and the page.

- Test data removed (Paul, 17 Dec 2026): the test people (Testadmin, Testchris, Testmick), their
  sign-ins, leave, sickness, allowances, payslips, P60s and documents, every stored file, and the
  audit rows about them. Kept: Paul's account and its audit rows, the settings, and the bank
  holidays with the audit rows of loading them.

## Choices made where the brief left room

- Set-up links last 24 hours, not 7 days: Supabase Auth's links can't last longer than 24 hours.
  With links handed over in person this matters less.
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
- The team calendar is one continuous strip of days (17 Dec 2026). It pans by mouse drag, swipe,
  sideways trackpad scroll, Shift + wheel and the left/right arrow keys; the Person column stays put.
  The heading shows the month that fills most of the view, and "days left" and the managers'
  balances follow that month's leave year. ‹ › go to the 1st of the month before or after, Today
  shows today with about a week before it. It loads two months back and four ahead, then two more
  months as the view nears either end. Phones show the same strip with 36 px day columns (it was
  a list of days before).
- "Add to my phone's calendar" downloads a calendar file of the closure days for the year shown.
  A live calendar feed would need a public link per person; not built.
- The leave pages say "Public holidays" (as the phone menu does); the brief's naming question is still open.
- Sickness: recorded by managers for working days only (weekends and closure days skipped), full
  day or half day for a single day, with an optional note seen by managers only.
- Employees: Admin is a separate tick box under Portal access. Payroll-only access shows only for
  someone who already has it.
- The phone menu also lists Approvals, Employees and Settings for the people who can use them.

## Not done yet

- A way for managers to add leave for someone else (for example leave more than 31 days back).
  Request leave tells staff to ask a manager, but there is no screen for it yet.
- The brief's payroll question, which payroll software: still open. Its PDFs carry names only.
  A file with only an initial ("P Stewart") or a nickname is kept back for payroll to pick the person.
- The portal.chromaticmaterials.com address. The site is live at https://chromatic-portal.pages.dev
  (Cloudflare Pages project `chromatic-portal`, builds `main` only, no preview builds). Set-up links
  use the address the admin's browser is on. Once the custom address works, set Supabase Auth's site URL
  to https://portal.chromaticmaterials.com and add it to the Pages project's custom domains.
- Loading the bank holidays automatically each year (today it's the Load from GOV.UK button).
