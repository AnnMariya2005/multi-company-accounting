# Multi-Company Accounting Management System

A Next.js 15 / React 19 / TypeScript accounting application backed by SQLite (`node:sqlite`).

## Requirements

- Node.js 22.13 or newer (the application uses the built-in `node:sqlite` module)
- npm

## First-time setup

1. Copy `.env.example` to `.env.local`.
2. Set `SESSION_SECRET` to a private random value of at least 32 characters.
3. Set `INITIAL_OWNER_PASSWORD` to a unique password of at least 14 characters. This password is used only when the database is first created and no users exist.
4. Install dependencies with `npm ci`.
5. Start the development server with `npm run dev`.
6. Open `http://localhost:3000` and sign in as username `owner` with the password you set in `INITIAL_OWNER_PASSWORD`.
7. Immediately review company names, business activities, currencies, hotel billing rates, bank accounts and user permissions in Settings before entering real transactions.

The database is created automatically in `data/accounting.db` unless `ACCOUNTING_DB_PATH` is set.

## Demo data

`npm run seed` resets the local database and inserts demonstration records and demonstration users. **It deletes existing application data. Do not run it against a live or client database.** Demo passwords are visible in the development-only login helper and must never be used for production.

## Client configuration still required

The requirements brief leaves several values for the owner/client to confirm. Do not treat sample values as real company data:

- Company 4's legal name and business activity
- Which bank belongs to each company and the actual account holder / account identifier
- Operating currency for each company
- AZIM billing basis (headcount, shifts or hours) and agreed rates
- Hotel attendance and salary calculation rules
- Which companies require purchasing and stock-cost treatment
- Who may correct issued invoices and whether bank details should print on invoices

No real bank account or IBAN is preconfigured by this project. Add each company's verified bank account in Settings before recording bank receipts or payments.

## Commands

- `npm run dev` — development server
- `npm run build` — production build
- `npm run start` — production server
- `npm run typecheck` — TypeScript check
- `npm test` — accounting tests
- `npm run seed` — destructive demo-data reset (local/demo use only)

## Deployment notes

Use HTTPS, set a strong persistent `SESSION_SECRET`, configure a secure database backup/restore process, and protect the SQLite database and `data/.session_secret` from public access. SQLite is suitable for a single-instance deployment; use a database designed for concurrent multi-instance production deployments if the application is scaled horizontally.
