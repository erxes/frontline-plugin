CREATE TABLE "frontline_conversation_ads" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"message_id" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"ad_id" text,
	"title" text,
	"body" text,
	"url" text,
	"click_id" text,
	"picture_url" text,
	CONSTRAINT "frontline_conversation_ads_org_message_key" UNIQUE("org_id","message_id"),
	CONSTRAINT "frontline_conversation_ads_org_conversation_opened_key" UNIQUE("org_id","conversation_id","opened_at")
);
--> statement-breakpoint
ALTER TABLE "frontline_meta_referrals" ADD COLUMN "body" text;--> statement-breakpoint
ALTER TABLE "frontline_meta_referrals" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "frontline_meta_referrals" ADD COLUMN "click_id" text;--> statement-breakpoint
ALTER TABLE "frontline_meta_referrals" ADD COLUMN "source_picture_url" text;--> statement-breakpoint
ALTER TABLE "frontline_conversation_ads" ADD CONSTRAINT "frontline_conversation_ads_conversation_fkey" FOREIGN KEY ("org_id","conversation_id") REFERENCES "public"."frontline_conversations"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_conversation_ads" ADD CONSTRAINT "frontline_conversation_ads_message_fkey" FOREIGN KEY ("org_id","message_id") REFERENCES "public"."frontline_messages"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_conversation_ads');