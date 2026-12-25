CREATE TABLE "frontline_agent_eval_cases" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"source_conversation_id" text,
	"title" text NOT NULL,
	"customer_message" text NOT NULL,
	"reference_answer" text,
	"expected_outcome" text DEFAULT 'any' NOT NULL,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_agent_eval_cases_org_id_key" UNIQUE("org_id","id")
);
--> statement-breakpoint
CREATE TABLE "frontline_agent_eval_results" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"case_id" text,
	"case_title" text NOT NULL,
	"customer_message" text NOT NULL,
	"reference_answer" text,
	"agent_answer" text NOT NULL,
	"handed_off" text,
	"blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tool_calls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"passed" boolean NOT NULL,
	"check_results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"latency_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "frontline_agent_eval_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"case_ids" text[] DEFAULT '{}' NOT NULL,
	"total_cases" integer DEFAULT 0 NOT NULL,
	"passed_cases" integer DEFAULT 0 NOT NULL,
	"failed_cases" integer DEFAULT 0 NOT NULL,
	"model" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontline_agent_eval_runs_org_id_key" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "frontline_agent_eval_cases" ADD CONSTRAINT "frontline_agent_eval_cases_agent_fkey" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."frontline_agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_agent_eval_results" ADD CONSTRAINT "frontline_agent_eval_results_run_fkey" FOREIGN KEY ("org_id","run_id") REFERENCES "public"."frontline_agent_eval_runs"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_agent_eval_results" ADD CONSTRAINT "frontline_agent_eval_results_case_fkey" FOREIGN KEY ("case_id") REFERENCES "public"."frontline_agent_eval_cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frontline_agent_eval_runs" ADD CONSTRAINT "frontline_agent_eval_runs_agent_fkey" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."frontline_agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "frontline_agent_eval_cases_org_agent_source_key" ON "frontline_agent_eval_cases" USING btree ("org_id","agent_id","source_conversation_id");--> statement-breakpoint
CREATE INDEX "frontline_agent_eval_cases_org_agent_created_idx" ON "frontline_agent_eval_cases" USING btree ("org_id","agent_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "frontline_agent_eval_results_org_run_case_key" ON "frontline_agent_eval_results" USING btree ("org_id","run_id","case_id");--> statement-breakpoint
CREATE INDEX "frontline_agent_eval_runs_org_agent_created_idx" ON "frontline_agent_eval_runs" USING btree ("org_id","agent_id","created_at","id");
--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_agent_eval_cases');
--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_agent_eval_runs');
--> statement-breakpoint
SELECT core_enable_tenant_rls('frontline_agent_eval_results');
