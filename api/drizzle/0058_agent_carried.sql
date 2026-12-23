ALTER TABLE "frontline_agents" ADD COLUMN "carried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "frontline_agents" ALTER COLUMN "carried_at" SET DEFAULT now();
