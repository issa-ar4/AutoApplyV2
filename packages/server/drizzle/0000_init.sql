CREATE TABLE `applications` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`run_id` text,
	`resume_id` text,
	`status` text DEFAULT 'ready' NOT NULL,
	`relevance` real,
	`score` text,
	`change_log` text,
	`gaps` text,
	`form_answers` text,
	`open_flags` integer DEFAULT 0 NOT NULL,
	`note` text,
	`applied_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`resume_id`) REFERENCES `resumes`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "applications_status_check" CHECK(status in ('ready', 'applied', 'needs_you', 'skipped', 'emailed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `applications_job_unique` ON `applications` (`job_id`);--> statement-breakpoint
CREATE INDEX `applications_status_idx` ON `applications` (`status`);--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`application_id` text NOT NULL,
	`apollo_id` text NOT NULL,
	`role` text NOT NULL,
	`name` text NOT NULL,
	`title` text,
	`company_domain` text NOT NULL,
	`email` text,
	`email_verified` integer DEFAULT false NOT NULL,
	`credits_used` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "contacts_role_check" CHECK(role in ('recruiter', 'hiring_manager'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `contacts_application_role_unique` ON `contacts` (`application_id`,`role`);--> statement-breakpoint
CREATE TABLE `emails` (
	`id` text PRIMARY KEY NOT NULL,
	`application_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`to_address` text NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`error` text,
	`sent_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "emails_status_check" CHECK(status in ('draft', 'approved', 'sent', 'downloaded', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `emails_to_sent_idx` ON `emails` (`to_address`,`sent_at`);--> statement-breakpoint
CREATE TABLE `estimates` (
	`id` text PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`input_hash` text NOT NULL,
	`rows` text NOT NULL,
	`low_micros` integer NOT NULL,
	`high_micros` integer NOT NULL,
	`apollo_credits` integer DEFAULT 0 NOT NULL,
	`assumptions` text NOT NULL,
	`confirmed_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `estimates_input_hash_idx` ON `estimates` (`input_hash`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`canonical_url` text,
	`board` text NOT NULL,
	`company` text NOT NULL,
	`company_domain` text,
	`title` text NOT NULL,
	`location` text,
	`dedupe_key` text NOT NULL,
	`posting` text,
	`status` text DEFAULT 'open' NOT NULL,
	`apply_by_hand` integer DEFAULT false NOT NULL,
	`posted_at` integer,
	`fetched_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "jobs_board_check" CHECK(board in ('greenhouse', 'lever', 'ashby', 'other', 'pasted')),
	CONSTRAINT "jobs_status_check" CHECK(status in ('open', 'closed', 'dead'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_canonical_url_unique` ON `jobs` (`canonical_url`);--> statement-breakpoint
CREATE INDEX `jobs_dedupe_key_idx` ON `jobs` (`dedupe_key`);--> statement-breakpoint
CREATE TABLE `ledger` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text,
	`step` text NOT NULL,
	`model` text NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cache_read_tokens` integer DEFAULT 0 NOT NULL,
	`cache_write_tokens` integer DEFAULT 0 NOT NULL,
	`web_searches` integer DEFAULT 0 NOT NULL,
	`apollo_credits` integer DEFAULT 0 NOT NULL,
	`batch` integer DEFAULT false NOT NULL,
	`cost_micros` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `ledger_run_idx` ON `ledger` (`run_id`);--> statement-breakpoint
CREATE INDEX `ledger_step_idx` ON `ledger` (`step`,`model`);--> statement-breakpoint
CREATE TABLE `profile` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`data` text NOT NULL,
	`preferences` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "profile_single_row" CHECK(id = 1)
);
--> statement-breakpoint
CREATE TABLE `resumes` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`job_id` text,
	`source_id` text,
	`file_name` text,
	`mime_type` text,
	`file_path` text,
	`raw_text` text,
	`data` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "resumes_kind_check" CHECK(kind in ('master', 'tailored', 'uploaded'))
);
--> statement-breakpoint
CREATE INDEX `resumes_job_idx` ON `resumes` (`job_id`);--> statement-breakpoint
CREATE TABLE `run_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`seq` integer NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`input` text,
	`output` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "run_steps_status_check" CHECK(status in ('pending', 'running', 'done', 'failed', 'skipped'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `run_steps_run_seq_unique` ON `run_steps` (`run_id`,`seq`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`tool` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`input` text NOT NULL,
	`estimate_id` text,
	`cap_micros` integer,
	`error` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimates`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "runs_kind_check" CHECK(kind in ('find_jobs', 'my_job_list', 'target_companies', 'tool')),
	CONSTRAINT "runs_status_check" CHECK(status in ('pending', 'running', 'paused', 'done', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX `runs_status_idx` ON `runs` (`status`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
