-- WhatsApp messages a customer or a user receives: the payment confirmation sent when a payment is recorded, and
-- the sign-in code. Both go out as approved WhatsApp templates, so the shop's own template names, languages and
-- variable order are configured in Super admin rather than hard-coded here; the token stays in the server's
-- environment, never in the database.
ALTER TABLE platform_config ADD COLUMN IF NOT EXISTS wa jsonb;

-- A WhatsApp sign-in code is generated and checked here, unlike the SMS one, which MSG91 both sends and verifies.
-- Only the hash is stored, so a copy of the table does not hand anyone a working code.
ALTER TABLE login_otps ADD COLUMN IF NOT EXISTS code_hash text NOT NULL DEFAULT '';
ALTER TABLE login_otps ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'sms';
