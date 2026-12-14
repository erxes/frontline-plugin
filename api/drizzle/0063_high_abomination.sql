ALTER TABLE "frontline_call_queues" ALTER COLUMN "total_calls" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "total_calls" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "answered_calls" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "answered_calls" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "abandoned_calls" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "abandoned_calls" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "transferred_calls" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "transferred_calls" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "avg_wait" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "avg_wait" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "avg_talk" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "avg_talk" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "sla_rate" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "frontline_call_queues" ALTER COLUMN "sla_rate" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_tags" ADD COLUMN "group_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "frontline_tags" ADD COLUMN "description" text DEFAULT '' NOT NULL;