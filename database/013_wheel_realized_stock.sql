-- Stock P&L on shares already called away, so the adjusted break-even covers the whole cycle (MATH-08).
-- Run by scripts/migrate.mjs after 012_member_brokers.sql. Additive: earlier code ignores the column.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);
ALTER TABLE public.wheel_ledger ADD COLUMN IF NOT EXISTS realized_stock numeric NOT NULL DEFAULT 0;
COMMIT;
