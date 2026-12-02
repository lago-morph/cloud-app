CREATE TABLE `signin_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`salt` text NOT NULL,
	`hash` text NOT NULL,
	`display_name` text,
	`admin` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `signin_accounts_username_unique` ON `signin_accounts` (`username`);
--> statement-breakpoint
CREATE TABLE `signin_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`locked_until` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `signin_attempts_username_unique` ON `signin_attempts` (`username`);
