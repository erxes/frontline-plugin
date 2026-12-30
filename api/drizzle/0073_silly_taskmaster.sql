CREATE TABLE "frontline_meta_posts" (
	"id" text NOT NULL,
	"org_id" text NOT NULL,
	"account_id" text NOT NULL,
	"content" text NOT NULL,
	"permalink" text,
	"created_at" timestamp with time zone NOT NULL,
	"meta_comments" integer,
	"reactions" integer,
	"shares" integer,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "frontline_meta_posts_pkey" PRIMARY KEY("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "frontline_meta_posts" ADD CONSTRAINT "frontline_meta_posts_account_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."frontline_integration_accounts"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_meta_posts_org_account_idx" ON "frontline_meta_posts" USING btree ("org_id","account_id");--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_meta_posts');