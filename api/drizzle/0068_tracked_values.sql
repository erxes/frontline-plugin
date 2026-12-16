CREATE TABLE "frontline_tracked_values" (
	"org_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"string_value" text,
	"number_value" double precision,
	"date_value" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_tracked_values_pkey" PRIMARY KEY("org_id","record_type","record_id","key")
);
--> statement-breakpoint
CREATE INDEX "frontline_tracked_values_org_key_idx" ON "frontline_tracked_values" USING btree ("org_id","record_type","key");--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_tracked_values');
--> statement-breakpoint
-- The values a website tracked on its visitors and their companies, as core's customer and
-- company filters read them (the manifest's `relations`, src/relations.ts): "Tracked data:
-- count ≥ 1 where Key is plan and Value is pro". One row per record and key.
CREATE VIEW "frontline_customer_tracked_values" AS
SELECT
  v."org_id",
  v."record_id",
  v."key",
  v."string_value" AS "value",
  v."number_value" AS "number",
  v."date_value" AS "date",
  v."updated_at"
FROM "frontline_tracked_values" v
WHERE v."record_type" = 'customer';
--> statement-breakpoint
CREATE VIEW "frontline_company_tracked_values" AS
SELECT
  v."org_id",
  v."record_id",
  v."key",
  v."string_value" AS "value",
  v."number_value" AS "number",
  v."date_value" AS "date",
  v."updated_at"
FROM "frontline_tracked_values" v
WHERE v."record_type" = 'company';
--> statement-breakpoint
-- Core reads them as erxes_core_reader, its role for plugins' views.
GRANT SELECT ON "frontline_customer_tracked_values", "frontline_company_tracked_values"
  TO erxes_core_reader;
