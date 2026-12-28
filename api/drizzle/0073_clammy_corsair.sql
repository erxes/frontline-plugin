CREATE TABLE "frontline_mail_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"message_id" text NOT NULL,
	"subject" text NOT NULL,
	"content" text NOT NULL,
	"resolves" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "frontline_mail_drafts" ADD CONSTRAINT "frontline_mail_drafts_conversation_fkey" FOREIGN KEY ("org_id","conversation_id") REFERENCES "public"."frontline_conversations"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_mail_drafts" ADD CONSTRAINT "frontline_mail_drafts_message_fkey" FOREIGN KEY ("org_id","message_id") REFERENCES "public"."frontline_messages"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "frontline_mail_drafts_org_message_key" ON "frontline_mail_drafts" USING btree ("org_id","message_id");--> statement-breakpoint
CREATE INDEX "frontline_mail_drafts_org_conversation_idx" ON "frontline_mail_drafts" USING btree ("org_id","conversation_id","created_at");--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_mail_drafts');
