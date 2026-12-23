-- Every form submission with a customer is a conversation of its form's channel, held by the
-- channel's Forms integration, its one message from the customer carrying the answers as a
-- `form` block. A visitor's submission arrives live (`api/src/modules/forms/conversations.ts`);
-- this function writes the ones from before, or copied in by core's import and
-- scripts/import-mongo.ts, as history: resolved and answered, announcing nothing. A submission
-- whose conversation `conversations.import` brought over gets its answers there, and the
-- conversation moves from the channel's Imported history to its Forms integration. NULL takes
-- every submission the caller sees; running it again adds nothing.
CREATE FUNCTION frontline_form_conversations(p_ids text[] DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO frontline_integrations (id, org_id, channel_id, kind, name, created_by)
  SELECT DISTINCT ON (f.org_id, f.channel_id)
    gen_random_uuid()::text, f.org_id, f.channel_id, 'form', 'Forms', f.created_by
  FROM frontline_form_submissions s
  JOIN frontline_forms f ON f.org_id = s.org_id AND f.id = s.form_id
  WHERE (p_ids IS NULL OR s.id = ANY (p_ids))
    AND (s.customer_id IS NOT NULL OR s.conversation_id IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM frontline_integrations i
      WHERE i.org_id = f.org_id AND i.channel_id = f.channel_id AND i.kind = 'form'
    )
  ORDER BY f.org_id, f.channel_id, f.created_at, f.id;

  INSERT INTO frontline_public_keys (key, org_of, kind, target_id)
  SELECT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), i.org_id, 'integration', i.id
  FROM frontline_integrations i
  WHERE i.kind = 'form'
    AND NOT EXISTS (
      SELECT 1 FROM frontline_public_keys k WHERE k.kind = 'integration' AND k.target_id = i.id
    );

  UPDATE frontline_conversations c SET integration_id = (
    SELECT i.id FROM frontline_integrations i
    WHERE i.org_id = c.org_id AND i.channel_id = c.channel_id AND i.kind = 'form'
    ORDER BY i.created_at, i.id LIMIT 1
  )
  FROM frontline_form_submissions s
  JOIN frontline_forms f ON f.org_id = s.org_id AND f.id = s.form_id
  WHERE (p_ids IS NULL OR s.id = ANY (p_ids))
    AND c.org_id = s.org_id AND c.id = s.conversation_id AND c.channel_id = f.channel_id
    AND EXISTS (
      SELECT 1 FROM frontline_integrations old
      WHERE old.id = c.integration_id AND old.kind = 'imported'
    );

  INSERT INTO frontline_conversations (
    id, org_id, channel_id, integration_id, customer_id, external_id, status, operator, content,
    customer_responded_last, last_message_at, resolved_at, created_at, updated_at
  )
  SELECT
    coalesce(s.conversation_id, gen_random_uuid()::text), s.org_id, f.channel_id,
    (
      SELECT i.id FROM frontline_integrations i
      WHERE i.org_id = f.org_id AND i.channel_id = f.channel_id AND i.kind = 'form'
      ORDER BY i.created_at, i.id LIMIT 1
    ),
    s.customer_id, s.id, 'resolved', 'bot', f.name, false, s.created_at, s.created_at,
    s.created_at, s.created_at
  FROM frontline_form_submissions s
  JOIN frontline_forms f ON f.org_id = s.org_id AND f.id = s.form_id
  WHERE (p_ids IS NULL OR s.id = ANY (p_ids))
    AND s.customer_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM frontline_conversations c WHERE c.id = s.conversation_id)
  ON CONFLICT DO NOTHING;

  UPDATE frontline_form_submissions s SET conversation_id = c.id
  FROM frontline_conversations c
  JOIN frontline_integrations i ON i.id = c.integration_id AND i.kind = 'form'
  WHERE (p_ids IS NULL OR s.id = ANY (p_ids))
    AND s.conversation_id IS NULL AND c.org_id = s.org_id AND c.external_id = s.id;

  INSERT INTO frontline_messages (
    id, org_id, conversation_id, customer_id, content, blocks, external_id, created_at, queued_at
  )
  SELECT
    gen_random_uuid()::text, c.org_id, c.id, c.customer_id, f.name,
    jsonb_build_array(jsonb_build_object(
      'kind', 'form',
      'title', coalesce(nullif(f.title, ''), f.name),
      'answers', coalesce((
        SELECT jsonb_agg(
          jsonb_build_object('label', ff.label, 'value', a.value)
          ORDER BY ff.page_number, ff."order", ff.id
        )
        FROM frontline_form_answers a
        JOIN frontline_form_fields ff ON ff.org_id = a.org_id AND ff.id = a.field_id
        WHERE a.org_id = s.org_id AND a.submission_id = s.id
      ), '[]'::jsonb)
    )),
    s.id, s.created_at, s.created_at
  FROM frontline_form_submissions s
  JOIN frontline_forms f ON f.org_id = s.org_id AND f.id = s.form_id
  JOIN frontline_conversations c ON c.org_id = s.org_id AND c.id = s.conversation_id
  WHERE p_ids IS NULL OR s.id = ANY (p_ids)
  ON CONFLICT DO NOTHING;

  UPDATE frontline_conversations c SET
    message_count = (
      SELECT count(*) FROM frontline_messages m WHERE m.conversation_id = c.id AND NOT m.internal
    ),
    content = coalesce(nullif(c.content, ''), f.name)
  FROM frontline_form_submissions s
  JOIN frontline_forms f ON f.org_id = s.org_id AND f.id = s.form_id
  WHERE (p_ids IS NULL OR s.id = ANY (p_ids)) AND c.org_id = s.org_id AND c.id = s.conversation_id;
$$;--> statement-breakpoint
-- Every organisation's submissions from before, which the plugin's role sees without FORCE
-- row-level security until FORCE is back, in this transaction.
ALTER TABLE "frontline_integrations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_conversations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_messages" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_forms" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_fields" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_submissions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_answers" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT frontline_form_conversations();--> statement-breakpoint
ALTER TABLE "frontline_integrations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_conversations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_forms" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_fields" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_submissions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_answers" FORCE ROW LEVEL SECURITY;
