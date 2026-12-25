-- Stop Frontline first. Run as the database owner with BYPASSRLS.
-- Refuse a downgrade that would orphan an account or discard history.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL row_security = off;
SELECT pg_advisory_xact_lock(hashtext('frontline:migrate'));
DO $$
BEGIN
  IF (SELECT max(created_at) FROM __drizzle_migrations_frontline) IS DISTINCT FROM 1797923595252 THEN
    RAISE EXCEPTION 'Expected Frontline migration 0070 to be the latest';
  END IF;
  IF EXISTS (SELECT FROM frontline_integration_accounts WHERE provider = 'whatsapp')
     OR EXISTS (SELECT FROM frontline_public_keys WHERE kind IN ('whatsapp', 'whatsapp-waba'))
     OR EXISTS (SELECT FROM frontline_integrations WHERE kind = 'whatsapp')
     OR EXISTS (SELECT FROM frontline_messages WHERE delivery_status IN ('delivered', 'read'))
     OR EXISTS (SELECT FROM frontline_whatsapp_identities)
     OR EXISTS (SELECT FROM frontline_whatsapp_parts)
     OR EXISTS (SELECT FROM frontline_whatsapp_signups) THEN
    RAISE EXCEPTION 'WhatsApp data exists. Use the application rollback procedure in WHATSAPP.md';
  END IF;
END $$;
DROP TABLE frontline_whatsapp_identities, frontline_whatsapp_parts, frontline_whatsapp_signups;
ALTER TABLE frontline_messages
  DROP CONSTRAINT frontline_messages_org_id_key,
  DROP CONSTRAINT frontline_messages_delivery_status_check,
  ADD CONSTRAINT frontline_messages_delivery_status_check
    CHECK (delivery_status IN ('queued', 'sending', 'sent', 'failed'));
ALTER TABLE frontline_integration_accounts
  DROP CONSTRAINT frontline_integration_accounts_provider_check,
  ADD CONSTRAINT frontline_integration_accounts_provider_check
    CHECK (provider IN ('facebook', 'instagram', 'telegram', 'discord', 'mail', 'call', 'callpro'));
DELETE FROM __drizzle_migrations_frontline WHERE created_at IN (1797919720050, 1797923595252);
COMMIT;
