ALTER TABLE "oauth_grants" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD COLUMN "can_send" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD COLUMN "send_limit" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD COLUMN "sends_day" date;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD COLUMN "sends_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;