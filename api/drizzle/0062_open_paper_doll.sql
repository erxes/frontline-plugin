ALTER TABLE "frontline_integration_accounts" DROP CONSTRAINT "frontline_integration_accounts_status_check";--> statement-breakpoint
ALTER TABLE "frontline_calls" DROP CONSTRAINT "frontline_calls_account_fkey";
--> statement-breakpoint
ALTER TABLE "frontline_calls" ADD CONSTRAINT "frontline_calls_account_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."frontline_integration_accounts"("org_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_integration_accounts" ADD CONSTRAINT "frontline_integration_accounts_status_check" CHECK ("frontline_integration_accounts"."status" in ('healthy', 'broken', 'disconnected'));