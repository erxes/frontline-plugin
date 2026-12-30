CREATE TABLE "frontline_agent_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"last_answered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"person_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "frontline_agent_sessions" ADD CONSTRAINT "frontline_agent_sessions_conversation_fkey" FOREIGN KEY ("org_id","conversation_id") REFERENCES "public"."frontline_conversations"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_agent_sessions_org_conversation_idx" ON "frontline_agent_sessions" USING btree ("org_id","conversation_id","last_answered_at");--> statement-breakpoint
CREATE INDEX "frontline_agent_sessions_org_created_idx" ON "frontline_agent_sessions" USING btree ("org_id","created_at","id");--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_agent_sessions');