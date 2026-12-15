CREATE TABLE "frontline_meta_referrals" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"integration_id" text NOT NULL,
	"sender_id" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"ad_id" text,
	"post_id" text,
	"title" text,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "frontline_meta_referrals_org_integration_sender_key" UNIQUE("org_id","integration_id","sender_id")
);
--> statement-breakpoint
ALTER TABLE "frontline_meta_referrals" ADD CONSTRAINT "frontline_meta_referrals_integration_fkey" FOREIGN KEY ("org_id","integration_id") REFERENCES "public"."frontline_integrations"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_meta_referrals_org_opened_idx" ON "frontline_meta_referrals" USING btree ("org_id","opened_at");
--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_meta_referrals');
