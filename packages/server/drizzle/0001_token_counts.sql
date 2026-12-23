CREATE TABLE `token_counts` (
	`hash` text PRIMARY KEY NOT NULL,
	`model` text NOT NULL,
	`tokens` integer NOT NULL,
	`created_at` integer NOT NULL
);
