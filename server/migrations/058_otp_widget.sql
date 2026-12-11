-- Sign-in codes on WhatsApp now go through MSG91's OTP widget rather than a Meta template, so we no longer make
-- or check the code ourselves: MSG91 does both, and hands back a reqId that identifies the attempt.
ALTER TABLE login_otps ADD COLUMN IF NOT EXISTS req_id text NOT NULL DEFAULT '';

-- login_otps.code_hash, added in 056 for the Meta path, is now unused: that path never sent a message, so the
-- column only ever held ''. It is left in place because migrations from 15 on never drop a column, and it is
-- NOT NULL DEFAULT '' so nothing has to write it.
