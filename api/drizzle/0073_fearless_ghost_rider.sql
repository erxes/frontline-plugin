ALTER TABLE "frontline_ticket_comments" DROP CONSTRAINT "frontline_ticket_comments_author_check";--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD COLUMN "mail_integration_id" text;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD COLUMN "mail_status_id" text;--> statement-breakpoint
ALTER TABLE "frontline_ticket_comments" ADD COLUMN "attachments" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_ticket_comments" ADD COLUMN "message_id" text;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD CONSTRAINT "frontline_pipelines_mail_integration_fkey" FOREIGN KEY ("mail_integration_id") REFERENCES "public"."frontline_integrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_pipelines" ADD CONSTRAINT "frontline_pipelines_mail_status_fkey" FOREIGN KEY ("mail_status_id") REFERENCES "public"."frontline_pipeline_statuses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_ticket_comments" ADD CONSTRAINT "frontline_ticket_comments_message_fkey" FOREIGN KEY ("message_id") REFERENCES "public"."frontline_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_pipelines_org_mail_integration_idx" ON "frontline_pipelines" USING btree ("org_id","mail_integration_id");--> statement-breakpoint
CREATE UNIQUE INDEX "frontline_ticket_comments_org_message_key" ON "frontline_ticket_comments" USING btree ("org_id","message_id");--> statement-breakpoint
ALTER TABLE "frontline_ticket_comments" ADD CONSTRAINT "frontline_ticket_comments_author_check" CHECK ("frontline_ticket_comments"."created_by" is null or "frontline_ticket_comments"."customer_id" is null);