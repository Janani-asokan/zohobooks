-- The fingerprint bridge installer a shop downloads and runs on its Windows PC. It is built on a Windows
-- machine by CI, so it cannot be baked into the Linux server image the way the desktop app is; the super admin
-- uploads it here instead, exactly as they already do for the Android app.
ALTER TABLE app_downloads DROP CONSTRAINT IF EXISTS app_downloads_platform_check;
ALTER TABLE app_downloads ADD CONSTRAINT app_downloads_platform_check CHECK (platform IN ('android', 'bridge'));
