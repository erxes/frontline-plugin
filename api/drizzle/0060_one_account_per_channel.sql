-- An account joins a channel once. Connecting the same Facebook connection twice from a channel
-- left one page in it two or three times. Each such account keeps the integration that receives
-- its conversations (its oldest active one, `activeIntegrationOf`); the others' conversations
-- move to it, a thread it has already merging into its own, and the extras go. Without FORCE
-- row-level security the plugin's role sees every organisation's rows until FORCE is back, in
-- this transaction.
ALTER TABLE "frontline_integrations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_conversations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_messages" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_conversation_tags" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_tickets" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_submissions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_survey_votes" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_calls" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Each extra integration, and the one its account keeps in that channel.
CREATE TEMP TABLE "frontline_extra_integrations" ON COMMIT DROP AS
SELECT "org_id", "id", first_value("id") OVER (
  PARTITION BY "org_id", "account_id", "channel_id" ORDER BY "is_active" DESC, "created_at", "id"
) AS "keeper_id"
FROM "frontline_integrations"
WHERE "account_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "frontline_extra_integrations" WHERE "id" = "keeper_id";--> statement-breakpoint
-- Each thread the keeper and its extras both have, and the conversation it merges into: the
-- keeper's, or else the oldest.
CREATE TEMP TABLE "frontline_merged_conversations" ON COMMIT DROP AS
SELECT c."org_id", c."id", first_value(c."id") OVER (
  PARTITION BY c."org_id", g."keeper_id", c."external_id"
  ORDER BY (c."integration_id" = g."keeper_id") DESC, c."created_at", c."id"
) AS "target_id"
FROM "frontline_conversations" c
JOIN (
  SELECT "org_id", "id", "keeper_id" FROM "frontline_extra_integrations"
  UNION
  SELECT "org_id", "keeper_id", "keeper_id" FROM "frontline_extra_integrations"
) g ON g."org_id" = c."org_id" AND g."id" = c."integration_id"
WHERE c."external_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "frontline_merged_conversations" WHERE "id" = "target_id";--> statement-breakpoint
-- A message moves unless its target has it already; of copies in several, the first moves.
UPDATE "frontline_messages" m SET "conversation_id" = mc."target_id"
FROM "frontline_merged_conversations" mc
WHERE m."org_id" = mc."org_id" AND m."conversation_id" = mc."id"
  AND (
    m."external_id" IS NULL
    OR (
      NOT EXISTS (
        SELECT 1 FROM "frontline_messages" t
        WHERE t."org_id" = m."org_id" AND t."conversation_id" = mc."target_id"
          AND t."external_id" = m."external_id"
      )
      AND m."id" = (
        SELECT min(o."id") FROM "frontline_messages" o
        JOIN "frontline_merged_conversations" omc ON omc."org_id" = o."org_id" AND omc."id" = o."conversation_id"
        WHERE omc."target_id" = mc."target_id" AND o."external_id" = m."external_id"
      )
    )
  );--> statement-breakpoint
INSERT INTO "frontline_conversation_tags" ("org_id", "conversation_id", "tag_id")
SELECT ct."org_id", mc."target_id", ct."tag_id"
FROM "frontline_conversation_tags" ct
JOIN "frontline_merged_conversations" mc ON mc."org_id" = ct."org_id" AND mc."id" = ct."conversation_id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "frontline_tickets" r SET "conversation_id" = mc."target_id" FROM "frontline_merged_conversations" mc
WHERE r."org_id" = mc."org_id" AND r."conversation_id" = mc."id";--> statement-breakpoint
UPDATE "frontline_form_submissions" r SET "conversation_id" = mc."target_id" FROM "frontline_merged_conversations" mc
WHERE r."org_id" = mc."org_id" AND r."conversation_id" = mc."id";--> statement-breakpoint
UPDATE "frontline_survey_votes" r SET "conversation_id" = mc."target_id" FROM "frontline_merged_conversations" mc
WHERE r."org_id" = mc."org_id" AND r."conversation_id" = mc."id";--> statement-breakpoint
UPDATE "frontline_calls" r SET "conversation_id" = mc."target_id" FROM "frontline_merged_conversations" mc
WHERE r."org_id" = mc."org_id" AND r."conversation_id" = mc."id";--> statement-breakpoint
-- A target counts the messages it holds now, and shows the latest of what merged into it.
UPDATE "frontline_conversations" c SET
  "message_count" = (
    SELECT count(*) FROM "frontline_messages" m
    WHERE m."org_id" = c."org_id" AND m."conversation_id" = c."id" AND NOT m."internal"
  ),
  "content" = CASE WHEN x."last_at" > c."last_message_at" THEN x."content" ELSE c."content" END,
  "last_message_at" = greatest(c."last_message_at", x."last_at"),
  "created_at" = least(c."created_at", x."first_at")
FROM (
  SELECT mc."org_id", mc."target_id", max(o."last_message_at") AS "last_at",
    min(o."created_at") AS "first_at",
    (array_agg(o."content" ORDER BY o."last_message_at" DESC))[1] AS "content"
  FROM "frontline_merged_conversations" mc
  JOIN "frontline_conversations" o ON o."org_id" = mc."org_id" AND o."id" = mc."id"
  GROUP BY mc."org_id", mc."target_id"
) x
WHERE c."org_id" = x."org_id" AND c."id" = x."target_id";--> statement-breakpoint
DELETE FROM "frontline_conversations" c USING "frontline_merged_conversations" mc
WHERE c."org_id" = mc."org_id" AND c."id" = mc."id";--> statement-breakpoint
UPDATE "frontline_conversations" c SET "integration_id" = e."keeper_id"
FROM "frontline_extra_integrations" e
WHERE c."org_id" = e."org_id" AND c."integration_id" = e."id";--> statement-breakpoint
DELETE FROM "frontline_public_keys" k USING "frontline_extra_integrations" e
WHERE k."kind" = 'integration' AND k."target_id" = e."id";--> statement-breakpoint
DELETE FROM "frontline_integrations" i USING "frontline_extra_integrations" e
WHERE i."org_id" = e."org_id" AND i."id" = e."id";--> statement-breakpoint
ALTER TABLE "frontline_integrations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_conversations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_conversation_tags" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_tickets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_submissions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_survey_votes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_calls" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "frontline_integrations_org_account_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "frontline_integrations_org_account_channel_key" ON "frontline_integrations" USING btree ("org_id","account_id","channel_id");
