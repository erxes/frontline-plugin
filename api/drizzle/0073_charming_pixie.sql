ALTER TABLE "frontline_calls" ADD COLUMN "queued_at" timestamp with time zone;--> statement-breakpoint
-- The plugin owns these tables. Restore FORCE in the same migration transaction.
ALTER TABLE frontline_calls NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE frontline_call_legs NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE frontline_integration_accounts NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
WITH phones AS (
 SELECT id, regexp_replace(regexp_replace(customer_phone, '[^0-9]', '', 'g'), '^0+', '') AS digits
 FROM frontline_calls
)
UPDATE frontline_calls c SET customer_phone = regexp_replace(p.digits, '^976(?=[0-9]{8}$)', '')
FROM phones p WHERE c.id=p.id AND p.digits <> '' AND (p.digits <> c.customer_phone OR p.digits ~ '^976[0-9]{8}$');--> statement-breakpoint
WITH queued AS (
 SELECT call_id, min((cdr->>'start')::timestamp) AS first_ring
 FROM frontline_call_legs
 WHERE (cdr->>'lastapp' IN ('Queue','Dial') OR cdr->>'action_type' LIKE '%QUEUE[%')
 AND cdr->>'start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$'
 AND pg_input_is_valid(cdr->>'start','timestamp')
 GROUP BY call_id
)
UPDATE frontline_calls c SET queued_at = q.first_ring AT TIME ZONE coalesce(a.config->>'timeZone','UTC')
FROM queued q, frontline_integration_accounts a WHERE c.id=q.call_id AND c.account_id=a.id;--> statement-breakpoint
ALTER TABLE frontline_integration_accounts FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE frontline_call_legs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE frontline_calls FORCE ROW LEVEL SECURITY;
