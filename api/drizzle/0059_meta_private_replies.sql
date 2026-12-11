CREATE TABLE "frontline_meta_private_replies" (
	"org_id" text NOT NULL,
	"provider" text NOT NULL,
	"comment_id" text NOT NULL,
	"account_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text NOT NULL,
	"meta_message_id" text,
	"recipient_id" text,
	"meta_code" integer,
	"meta_subcode" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_meta_private_replies_pkey" PRIMARY KEY("org_id","provider","comment_id"),
	CONSTRAINT "frontline_meta_private_replies_provider_check" CHECK ("frontline_meta_private_replies"."provider" in ('facebook', 'instagram')),
	CONSTRAINT "frontline_meta_private_replies_status_check" CHECK ("frontline_meta_private_replies"."status" in ('sending', 'sent', 'refused', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "frontline_meta_private_replies" ADD CONSTRAINT "frontline_meta_private_replies_account_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."frontline_integration_accounts"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "frontline_meta_private_replies_org_account_created_idx" ON "frontline_meta_private_replies" USING btree ("org_id","account_id","created_at");--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_meta_private_replies');