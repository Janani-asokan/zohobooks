-- The API keys the platform itself uses: Anthropic for the assistant, Brevo for outgoing email.
--
-- They were environment variables only, which made rotating one a job for whoever holds the SSH key: edit a
-- file on the server, restart the container. That matters because keys do have to be rotated -- one of ours was
-- exposed in a screenshot and stayed live for weeks precisely because replacing it was that awkward. A key you
-- cannot replace in a minute is a key that does not get replaced.
--
-- Stored like the MSG91 auth key already is, in this same row, and never sent back to the browser: Super admin
-- sees only the last four characters and whether a key is set.
ALTER TABLE platform_config ADD COLUMN secrets jsonb;
