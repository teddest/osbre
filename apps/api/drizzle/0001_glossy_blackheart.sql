ALTER TABLE "audit_events" ADD COLUMN "actor_issuer" text;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_subject" text;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_display_name" text;--> statement-breakpoint
ALTER TABLE "evaluations" ADD COLUMN "actor_issuer" text;--> statement-breakpoint
ALTER TABLE "evaluations" ADD COLUMN "actor_subject" text;--> statement-breakpoint
ALTER TABLE "evaluations" ADD COLUMN "actor_display_name" text;