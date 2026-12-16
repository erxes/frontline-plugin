CREATE TABLE "frontline_call_operator_events" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"account_id" text NOT NULL,
	"user_id" text NOT NULL,
	"extension" text NOT NULL,
	"status" text NOT NULL,
	"cause" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_call_operator_events_status_check" CHECK ("frontline_call_operator_events"."status" in ('unavailable', 'available', 'paused')),
	CONSTRAINT "frontline_call_operator_events_cause_check" CHECK ("frontline_call_operator_events"."cause" in ('member', 'pbx', 'offline', 'no_answer'))
);
--> statement-breakpoint
ALTER TABLE "frontline_call_operators" ADD COLUMN "seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "frontline_calls" ADD COLUMN "callback_outcome" text;--> statement-breakpoint
ALTER TABLE "frontline_calls" ADD COLUMN "callback_by" text;--> statement-breakpoint
ALTER TABLE "frontline_calls" ADD COLUMN "callback_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "frontline_calls" ADD COLUMN "texted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "frontline_call_operator_events" ADD CONSTRAINT "frontline_call_operator_events_account_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."frontline_integration_accounts"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_call_operator_events_org_account_extension_idx" ON "frontline_call_operator_events" USING btree ("org_id","account_id","extension","created_at");--> statement-breakpoint
ALTER TABLE "frontline_calls" ADD CONSTRAINT "frontline_calls_callback_outcome_check" CHECK ("frontline_calls"."callback_outcome" in ('reached', 'booked', 'no_answer', 'wrong_number'));--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_call_operator_events');
