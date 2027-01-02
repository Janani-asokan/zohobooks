-- What happened to the texts we send: sign-in codes, bill messages, attendance alerts.
--
-- MSG91 answering "success" means it ACCEPTED the message, not that it arrived. A template not approved for the
-- recipient's language, a number not on WhatsApp, a handset switched off for a week -- all of those look exactly
-- like a success to us, and a shopkeeper ringing up to say "the code never came" could not be answered.
--
-- Every send is written here as 'accepted'. A delivery report from MSG91 moves it on to 'delivered' or 'failed'.
-- One that never moves is the interesting case: accepted, never confirmed, nobody any the wiser. That is a single
-- query against this table rather than something nobody can see.
--
-- MSG91 does not publish the shape of its delivery-report callback, so `report` keeps the whole thing as it
-- arrived. Whatever we fail to understand today is still on disk to be read later.

CREATE TABLE IF NOT EXISTS message_sends (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel       text NOT NULL,                     -- 'sms' | 'whatsapp'
  feature       text NOT NULL DEFAULT 'other',     -- which part of the product sent it
  provider      text NOT NULL DEFAULT 'msg91',
  provider_ref  text NOT NULL DEFAULT '',          -- MSG91's reqId / request id, the only handle a report carries
  mobile        text NOT NULL DEFAULT '',          -- as sent, country code and all, so a report can be matched
  shop_id       uuid REFERENCES shops(id) ON DELETE SET NULL,
  sent_at       timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'accepted',  -- accepted | delivered | read | failed | unknown
  status_detail text NOT NULL DEFAULT '',          -- the provider's own wording, for support to quote
  reported_at   timestamptz,                       -- when a report arrived; NULL = still only accepted
  report        jsonb                              -- the callback, whole and unedited
);

-- A report arrives knowing only the provider's reference, so that lookup has to be quick.
CREATE INDEX IF NOT EXISTS message_sends_ref_idx ON message_sends (provider_ref) WHERE provider_ref <> '';
CREATE INDEX IF NOT EXISTS message_sends_sent_idx ON message_sends (sent_at DESC);
-- The question worth asking: what did we accept and never hear about again?
CREATE INDEX IF NOT EXISTS message_sends_unconfirmed_idx ON message_sends (sent_at DESC) WHERE reported_at IS NULL;
CREATE INDEX IF NOT EXISTS message_sends_shop_idx ON message_sends (shop_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS message_sends_mobile_idx ON message_sends (mobile, sent_at DESC) WHERE mobile <> '';
