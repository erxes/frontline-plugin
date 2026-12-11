ALTER TABLE "frontline_pipelines" ADD COLUMN "approve_public" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD COLUMN "portal_ids" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_tickets" ADD COLUMN "is_public" boolean DEFAULT true NOT NULL;