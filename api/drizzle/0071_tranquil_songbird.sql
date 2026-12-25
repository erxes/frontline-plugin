CREATE TABLE "frontline_agent_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"handed_off_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "frontline_integrations" ADD COLUMN "agent_mode" text DEFAULT 'autopilot' NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_integrations" ADD COLUMN "agent_schedule" jsonb;--> statement-breakpoint
ALTER TABLE "frontline_agent_drafts" ADD CONSTRAINT "frontline_agent_drafts_conversation_fkey" FOREIGN KEY ("org_id","conversation_id") REFERENCES "public"."frontline_conversations"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "frontline_agent_drafts_org_conversation_key" ON "frontline_agent_drafts" USING btree ("org_id","conversation_id");--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_agent_drafts');
