ALTER TABLE "frontline_agents" ADD COLUMN "core_agent_id" text;--> statement-breakpoint
ALTER TABLE "frontline_agents" ADD CONSTRAINT "frontline_agents_org_core_key" UNIQUE("org_id","core_agent_id");