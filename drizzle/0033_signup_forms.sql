CREATE TABLE "signup_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"description" text,
	"topic_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"segment_id" uuid,
	"ask_name" boolean DEFAULT false NOT NULL,
	"language" text,
	"redirect_url" text,
	"from_address" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "signup_forms" ADD CONSTRAINT "signup_forms_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signup_forms" ADD CONSTRAINT "signup_forms_segment_id_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "signup_forms_app_idx" ON "signup_forms" USING btree ("app_id");--> statement-breakpoint
-- Pending (double opt-in) contacts follow the suppression list too.
CREATE OR REPLACE FUNCTION contacts_follow_suppression() RETURNS trigger AS $$
BEGIN
  UPDATE contacts
     SET status = CASE
           WHEN NEW.reason IN ('hard_bounce', 'soft_bounce') THEN 'bounced'
           WHEN NEW.reason = 'complaint' THEN 'complained'
           ELSE 'unsubscribed'
         END,
         unsubscribed_at = COALESCE(unsubscribed_at, now()),
         updated_at = now()
   WHERE app_id = NEW.app_id
     AND email = lower(NEW.address)
     AND (status IN ('subscribed', 'pending')
          OR (status = 'unsubscribed' AND NEW.reason IN ('hard_bounce', 'soft_bounce', 'complaint')));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
