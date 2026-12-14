ALTER TABLE "frontline_ticket_comments" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD COLUMN "public_tickets" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD COLUMN "public_field_ids" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD COLUMN "approve_public" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD COLUMN "customer_comments" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD COLUMN "portal_ids" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_tickets" ADD COLUMN "is_public" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_ticket_comments" ADD COLUMN "customer_id" text;--> statement-breakpoint
ALTER TABLE "frontline_ticket_comments" ADD COLUMN "customer_name" text;--> statement-breakpoint
ALTER TABLE "frontline_ticket_comments" ADD COLUMN "is_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_ticket_comments" ADD CONSTRAINT "frontline_ticket_comments_author_check" CHECK (("frontline_ticket_comments"."created_by" is null) <> ("frontline_ticket_comments"."customer_id" is null));--> statement-breakpoint
CREATE TRIGGER frontline_ticket_comments_follow_merge BEFORE INSERT OR UPDATE OF customer_id ON frontline_ticket_comments FOR EACH ROW EXECUTE FUNCTION frontline_follow_merge('customer', 'customer_id');