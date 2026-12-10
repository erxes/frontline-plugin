CREATE TABLE "frontline_agent_knowledge" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"topic_id" text,
	"article_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_agent_knowledge_org_topic_agent_key" UNIQUE("org_id","topic_id","agent_id"),
	CONSTRAINT "frontline_agent_knowledge_org_article_agent_key" UNIQUE("org_id","article_id","agent_id"),
	CONSTRAINT "frontline_agent_knowledge_one_check" CHECK (num_nonnulls("frontline_agent_knowledge"."topic_id", "frontline_agent_knowledge"."article_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "frontline_agents" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"instructions" text NOT NULL,
	"provider" text,
	"model" text,
	"web" boolean DEFAULT false NOT NULL,
	"portal_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_agents_org_id_key" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "frontline_conversations" ADD COLUMN "agent_customer_id" text;--> statement-breakpoint
ALTER TABLE "frontline_knowledgebase_articles" ADD CONSTRAINT "frontline_knowledgebase_articles_org_id_key" UNIQUE("org_id","id");--> statement-breakpoint
ALTER TABLE "frontline_agent_knowledge" ADD CONSTRAINT "frontline_agent_knowledge_agent_fkey" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."frontline_agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_agent_knowledge" ADD CONSTRAINT "frontline_agent_knowledge_topic_fkey" FOREIGN KEY ("org_id","topic_id") REFERENCES "public"."frontline_knowledgebase_topics"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_agent_knowledge" ADD CONSTRAINT "frontline_agent_knowledge_article_fkey" FOREIGN KEY ("org_id","article_id") REFERENCES "public"."frontline_knowledgebase_articles"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_agent_knowledge_org_agent_idx" ON "frontline_agent_knowledge" USING btree ("org_id","agent_id");--> statement-breakpoint
CREATE INDEX "frontline_agents_org_created_idx" ON "frontline_agents" USING btree ("org_id","created_at","id");--> statement-breakpoint
-- Not valid: an integration may still name a core agent, until `modules/agents/copy.ts` copies it.
ALTER TABLE "frontline_integrations" ADD CONSTRAINT "frontline_integrations_agent_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."frontline_agents"("id") ON DELETE set null ON UPDATE no action NOT VALID;--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_agents');--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_agent_knowledge');--> statement-breakpoint
CREATE TRIGGER frontline_conversations_agent_follow_merge BEFORE INSERT OR UPDATE OF agent_customer_id ON frontline_conversations FOR EACH ROW EXECUTE FUNCTION frontline_follow_merge('customer', 'agent_customer_id');
