CREATE TABLE "imap_expunged_floors" (
	"mailbox_id" uuid PRIMARY KEY NOT NULL,
	"modseq" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jmap_change_floors" (
	"account_id" uuid NOT NULL,
	"type" text NOT NULL,
	"modseq" bigint NOT NULL,
	CONSTRAINT "jmap_change_floors_account_id_type_pk" PRIMARY KEY("account_id","type")
);
--> statement-breakpoint
ALTER TABLE "imap_expunged" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "imap_expunged_floors" ADD CONSTRAINT "imap_expunged_floors_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE cascade ON UPDATE no action;