CREATE TABLE "frontline_meta_page_posts" (
	"org_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"account_id" text NOT NULL,
	"post_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_meta_page_posts_pkey" PRIMARY KEY("org_id","idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "frontline_meta_page_posts" ADD CONSTRAINT "frontline_meta_page_posts_account_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."frontline_integration_accounts"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_meta_page_posts_org_account_idx" ON "frontline_meta_page_posts" USING btree ("org_id","account_id");
--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_meta_page_posts');
