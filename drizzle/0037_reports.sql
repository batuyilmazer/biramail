CREATE TABLE "dmarc_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization" text NOT NULL,
	"report_id" text NOT NULL,
	"domain" text NOT NULL,
	"begin_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"policy" jsonb NOT NULL,
	"records" jsonb NOT NULL,
	"pass_count" integer NOT NULL,
	"fail_count" integer NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tls_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization" text NOT NULL,
	"report_id" text NOT NULL,
	"begin_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"policies" jsonb NOT NULL,
	"success_count" integer NOT NULL,
	"failure_count" integer NOT NULL,
	"via" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "dmarc_reports_org_report" ON "dmarc_reports" USING btree ("organization","report_id");--> statement-breakpoint
CREATE INDEX "dmarc_reports_domain_end" ON "dmarc_reports" USING btree ("domain","end_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tls_reports_org_report" ON "tls_reports" USING btree ("organization","report_id");--> statement-breakpoint
CREATE INDEX "tls_reports_end" ON "tls_reports" USING btree ("end_at");