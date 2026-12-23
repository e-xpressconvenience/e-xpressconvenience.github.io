# Xpress stock reservation — isolated prototype

**NOT a production migration. Do not execute these files in the production SQL editor.** This folder is intentionally not in any migration or deployment path. No web pages, service-worker assets, checkout code, order triggers, or live data are changed by this prototype.

## Review and design

The repository is a static GitHub Pages site with a browser basket and WhatsApp quotation handoff. Its catalogue IDs represent product variants, not a merchant's inventory. The live Supabase inventory foundation already has shops, memberships, items (per-shop SKU, catalogue product ID and variant), tickets, and movement history in a private schema. Its staff-authorized RPCs use locks to serialize stock changes per shop. The customer order and delivery subsystem is separate.

We retain the existing 15-minute hold and 24-hour count freshness rules. A reservation reduces **available**, not physical, stock. Confirmation records the actual sale; cancellation or expiry frees the held quantity. A till sale checks available quantity before decrementing stock. A multi-item hold succeeds entirely or rolls back. Each hold/sale/count has a stable reference; retries of the same operation must reuse that reference and payload; a new transaction must use a new reference.

Candidate changes:
- A till integration identity cannot make a stock-count adjustment; only authorized merchant and Xpress staff can count.
- Reuse of a count reference from another operator is rejected rather than reported as a successful duplicate.
- Closing a hold returns the original expiry consistently, including on retry.

The existing membership guard, private schema, default-deny RLS and atomic transaction rules remain intact. Existing stock hold/confirm/cancel actions are **staff-only**. No customer or merchant account/client should receive a service role key.

## Local execution

Dependencies: PostgreSQL 17 executables (initdb, pg_ctl and postgres on PATH or set PG_BIN to their directory); Node.js; npm. Use an ordinary non-root local OS user. From this folder:

    npm ci --ignore-scripts --no-audit --no-fund
    npm run test:baseline
    npm test

The test runner starts and stops a newly initialized temporary PostgreSQL cluster on a random loopback-only port, using a random password and synthetic users and stock. It does not use database credentials, a Supabase URL, or any existing database. It cannot deploy the candidate remotely. If the port is unavailable, rerun. For preinstalled dependencies use NODE_PATH; the reported tests used a preinstalled pg 8.16.3 and embedded PostgreSQL 17.6. No dependency downloads were required during the reported run.

- local-baseline.sql: test-only schema replica of the reviewed stock definitions, with synthetic auth.uid() stub (not actual Supabase Auth). No user data or credentials.
- candidate.sql: proposed replacement of the private stock transaction function, not an applied migration.
- test.cjs: real independent database sessions; verifies that the competing transaction waits on a database lock before the first commits. Also tests retries, expiry, authorization, reconciliation, allocation, and multi-line rollback.
- test-results.txt: actual test output. Baseline expectations describe existing behavior, including known permission/replay gaps; candidate assertions test the hardened behavior.

## Merchant onboarding requirements

**Shared stock** is safe only if every physical till and Xpress sale acquires the database reservation/sale before the merchant hands over or promises the item. A webhook reporting a sale after it happened, delayed polling, offline tills, or a merchant bypassing the phone cannot guarantee this. Authenticate and assign an integration identity per merchant; derive a stable reference from the merchant's POS transaction ID. On uncertain response, retry with exactly the same reference and payload; never generate a new ID to retry. Do not approve shared mode until the real POS can pre-authorize a sale against Xpress and fail closed when offline.

**Allocated stock** is separate counted stock physically put aside for Xpress. Till sales are blocked in that pool; merchants cannot sell allocated goods in the shop. Use allocation/manual confirmation until an existing till supports the shared-stock workflow. Merchant staff using a phone can submit a sale before accepting payment/handing over goods. Unsynced counts or shortages need review, not automatic positive inventory.

## Unresolved production integration

Customer checkout is still quote-only; public customer orders and this stock ledger are not connected. The proposed pilot is staff-mediated: confirm final merchant/variant, hold via the staff RPC, then confirm only at the agreed fulfilment event (or cancel). In the next phase use one authorized server transaction binding the reservation to the specific order and merchant, verifying price and ownership, and coordinating order state; handle expiry, payment callbacks, refunds/returns and recovery. Do not let the existing order-create path bypass stock checks. Enforce expiry safely, including at physical pickup; do not collect payment on a hold that may lapse without an explicit payment/fulfilment policy.

Before deployment verify Supabase JWT and API privileges in an isolated Supabase environment, inspect and address existing order/authorization issues privately, check the actual POS systems and offline behavior, verify product/variant mappings and counts, run staging tests and obtain owner approval. The local database is not a complete Supabase Auth/PostgREST or production end-to-end test.
