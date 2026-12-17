# Chromatic Portal: instructions for Claude Code

- The requirements are in Paul's brief "Portal brief: Chromatic staff portal, first build" (17 Dec 2026)
  and the design canvas "Chromatic portal: leave, payslips and documents". `docs/build-notes.md` records
  what has been built and the choices made.
- The portal shares nothing with HUB: never point it at HUB's Supabase project, repository or Cloudflare site.
- Every rule about who can see what is enforced in the database (row-level security and the functions in
  `supabase/migrations/`), not only hidden in the screens. Run `npm run test:db` after any database change.
- Plain language on every screen, button, message and email. Errors say what to do next.
- Emails never contain pay figures. Home never shows them.
- Never put the Supabase service key in the browser code.
