# Chromatic Portal

The staff portal for Chromatic Materials: leave, payslips, documents and
employee records. It is separate from HUB and shares nothing with it: its
own repository, Supabase project (`chromatic-portal`, London, ref
`esypdgumlaiaxxfofmhh`) and Cloudflare site.

## Parts

| Part | Where |
| --- | --- |
| Website | React + TypeScript (Vite), built to `dist/`, served by Cloudflare Pages |
| Database, sign-in, files | Supabase project `chromatic-portal` |
| Rules | `supabase/migrations/` (tables, row-level security, leave counting) |
| Server functions | `supabase/functions/admin-users`, `supabase/functions/bank-holidays`, `supabase/functions/payslip-file` |
| Sign-in email wording (not used: the portal sends no email) | `supabase/templates/` |

The browser holds only the publishable key. The service key lives only in
the server functions.

## Commands

```bash
npm install
npm run dev        # local site at http://localhost:5173, using the real project
npm test           # leave-rule tests
npm run test:db    # applies every migration to a throwaway PostgreSQL 17 and checks the rules
npm run build
```

## Cloudflare Pages

- Project `chromatic-portal`, live at https://chromatic-portal.pages.dev. Builds `main` only.
- Build command: `npm install && npm run check`
- Output folder: `dist`
- `public/_redirects` sends every path to the app; `public/_headers` sets the security headers.

## Changing the database

Add a new file to `supabase/migrations/` (never edit an applied one), run
`npm run test:db`, then apply it to the project and name the local file
with the version Supabase records.
