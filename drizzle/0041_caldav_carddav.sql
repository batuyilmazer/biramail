CREATE TABLE "dav_collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" uuid NOT NULL,
	"kind" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "dav_collections_owner_kind_slug_unique" UNIQUE("owner","kind","slug")
);
--> statement-breakpoint
CREATE TABLE "dav_items" (
	"collection" uuid NOT NULL,
	"path" text NOT NULL,
	"uid" text,
	"content" text,
	"etag" text,
	"revision" integer NOT NULL,
	CONSTRAINT "dav_items_collection_path_pk" PRIMARY KEY("collection","path"),
	CONSTRAINT "dav_items_collection_uid_unique" UNIQUE("collection","uid")
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "permissions" text[];--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "calendars" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "contacts" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "dav_collections" ADD CONSTRAINT "dav_collections_owner_mail_accounts_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dav_items" ADD CONSTRAINT "dav_items_collection_dav_collections_id_fk" FOREIGN KEY ("collection") REFERENCES "public"."dav_collections"("id") ON DELETE cascade ON UPDATE no action;