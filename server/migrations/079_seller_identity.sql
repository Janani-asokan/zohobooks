-- Who we are on the tax invoice a shop gets for its subscription.
--
-- These were environment variables only, which meant the one thing standing between collecting GST and issuing
-- a lawful invoice for it was an SSH session and a container restart. It stayed undone for weeks. Everything
-- else on the platform's settings -- SMS, WhatsApp, the GSTIN lookup, the app downloads -- is edited in Super
-- admin, and this is more consequential than any of them.
--
-- The environment variables keep working and remain the fallback, so nothing that is set today changes.
ALTER TABLE platform_config ADD COLUMN seller jsonb;
