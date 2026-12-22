-- Two things the app_downloads check constraint never allowed, so both failed at the last step:
--
--  * 'driver' -- the scanner maker's Windows driver. The upload screen, the service and the download route
--    were all shipped, but the insert was refused by this constraint, so the file could never be stored and
--    the setup panel's driver step could never go green.
--  * 'scanner-photo-1..3' -- photographs of the device for the home page.
--
-- Widened rather than dropped: the whole point of the constraint is that this table is served to the public,
-- so what may be in it stays a short, named list.
ALTER TABLE app_downloads DROP CONSTRAINT IF EXISTS app_downloads_platform_check;
ALTER TABLE app_downloads ADD CONSTRAINT app_downloads_platform_check
  CHECK (platform IN ('android', 'bridge', 'driver', 'scanner-photo-1', 'scanner-photo-2', 'scanner-photo-3'));
