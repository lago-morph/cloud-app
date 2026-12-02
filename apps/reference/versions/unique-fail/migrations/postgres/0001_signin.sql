CREATE TABLE "signin_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"salt" text NOT NULL,
	"hash" text NOT NULL,
	"display_name" text,
	"admin" boolean DEFAULT false NOT NULL,
	CONSTRAINT "signin_accounts_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "signin_attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"locked_until" bigint,
	CONSTRAINT "signin_attempts_username_unique" UNIQUE("username")
);
