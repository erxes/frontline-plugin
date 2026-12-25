CREATE TABLE "frontline_whatsapp_identities" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"account_id" text NOT NULL,
	"business_user_id" text NOT NULL,
	"phone" text,
	"user_first" boolean NOT NULL,
	CONSTRAINT "frontline_whatsapp_identities_user_key" UNIQUE("org_id","account_id","business_user_id"),
	CONSTRAINT "frontline_whatsapp_identities_phone_key" UNIQUE("org_id","account_id","phone")
);
--> statement-breakpoint
ALTER TABLE "frontline_whatsapp_identities" ADD CONSTRAINT "frontline_whatsapp_identities_account_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."frontline_integration_accounts"("org_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_whatsapp_identities');
