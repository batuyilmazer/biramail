CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_id" uuid NOT NULL,
	"email" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"language" text,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'subscribed' NOT NULL,
	"source" text DEFAULT 'api' NOT NULL,
	"unsubscribed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_app_email_key" UNIQUE("app_id","email")
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contacts_app_created_idx" ON "contacts" USING btree ("app_id","created_at");--> statement-breakpoint
-- Contacts follow the app's suppression list: bounces, complaints and one-click unsubscribes.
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
     AND (status = 'subscribed'
          OR (status = 'unsubscribed' AND NEW.reason IN ('hard_bounce', 'soft_bounce', 'complaint')));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER suppressions_update_contacts AFTER INSERT ON suppressions
  FOR EACH ROW EXECUTE FUNCTION contacts_follow_suppression();
