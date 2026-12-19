CREATE TABLE "warmup_reports" (
	"day" date NOT NULL,
	"seed" text NOT NULL,
	"inbox" integer DEFAULT 0 NOT NULL,
	"spam" integer DEFAULT 0 NOT NULL,
	"missing" integer DEFAULT 0 NOT NULL,
	"replied" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warmup_reports_day_seed_pk" PRIMARY KEY("day","seed")
);
--> statement-breakpoint
CREATE TABLE "warmup_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"start_date" date,
	"schedule" jsonb NOT NULL,
	"seeding_enabled" boolean DEFAULT true NOT NULL,
	"volume_mode" text DEFAULT 'fill' NOT NULL,
	"volume_value" integer DEFAULT 0 NOT NULL,
	"per_seed_cap" integer DEFAULT 10 NOT NULL,
	"taper_enabled" boolean DEFAULT true NOT NULL,
	"tapered_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
