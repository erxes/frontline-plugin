CREATE TABLE "frontline_account_rooms" (
	"org_id" text NOT NULL,
	"account_id" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"parent_id" text,
	"server_id" text NOT NULL,
	"server_name" text NOT NULL,
	"integration_id" text,
	"loaded_at" timestamp with time zone,
	CONSTRAINT "frontline_account_rooms_pkey" PRIMARY KEY("org_id","account_id","external_id")
);
--> statement-breakpoint
ALTER TABLE "frontline_account_rooms" ADD CONSTRAINT "frontline_account_rooms_account_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."frontline_integration_accounts"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_account_rooms" ADD CONSTRAINT "frontline_account_rooms_integration_fkey" FOREIGN KEY ("integration_id") REFERENCES "public"."frontline_integrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_account_rooms_org_integration_idx" ON "frontline_account_rooms" USING btree ("org_id","integration_id");
--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_account_rooms');