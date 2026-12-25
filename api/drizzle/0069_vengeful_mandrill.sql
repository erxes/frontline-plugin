CREATE TABLE "frontline_whatsapp_parts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"account_id" text NOT NULL,
	"wamid" text NOT NULL,
	"message_id" text,
	"position" integer,
	"status" text DEFAULT 'sent' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_whatsapp_parts_wamid_key" UNIQUE("org_id","account_id","wamid"),
	CONSTRAINT "frontline_whatsapp_parts_position_key" UNIQUE("org_id","message_id","position")
);
--> statement-breakpoint
CREATE TABLE "frontline_whatsapp_signups" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"user_id" text NOT NULL,
	"waba_id" text NOT NULL,
	"business_name" text NOT NULL,
	"business_id" text,
	"secret" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "frontline_messages" DROP CONSTRAINT "frontline_messages_delivery_status_check";--> statement-breakpoint
ALTER TABLE "frontline_integration_accounts" DROP CONSTRAINT "frontline_integration_accounts_provider_check";--> statement-breakpoint
ALTER TABLE "frontline_whatsapp_parts" ADD CONSTRAINT "frontline_whatsapp_parts_account_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."frontline_integration_accounts"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_messages" ADD CONSTRAINT "frontline_messages_org_id_key" UNIQUE("org_id","id");--> statement-breakpoint
ALTER TABLE "frontline_whatsapp_parts" ADD CONSTRAINT "frontline_whatsapp_parts_message_fkey" FOREIGN KEY ("org_id","message_id") REFERENCES "public"."frontline_messages"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_whatsapp_parts_created_idx" ON "frontline_whatsapp_parts" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "frontline_whatsapp_signups_expiry_idx" ON "frontline_whatsapp_signups" USING btree ("org_id","expires_at");--> statement-breakpoint
ALTER TABLE "frontline_messages" ADD CONSTRAINT "frontline_messages_delivery_status_check" CHECK ("frontline_messages"."delivery_status" in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed'));--> statement-breakpoint
ALTER TABLE "frontline_integration_accounts" ADD CONSTRAINT "frontline_integration_accounts_provider_check" CHECK ("frontline_integration_accounts"."provider" in ('facebook', 'instagram', 'whatsapp', 'telegram', 'discord', 'mail', 'call', 'callpro'));--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_whatsapp_parts');
--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_whatsapp_signups');
