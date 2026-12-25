CREATE TABLE `connections` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`label` text NOT NULL,
	`auth_state` text DEFAULT 'disconnected' NOT NULL,
	`epoch` integer DEFAULT 1 NOT NULL,
	`contract_version` text,
	`tool_digest` text,
	`capabilities` text DEFAULT '{}' NOT NULL,
	`contract_checked_at` integer
);
--> statement-breakpoint
CREATE TABLE `events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`transition_key` text NOT NULL,
	`connection_id` text NOT NULL,
	`item_id` text NOT NULL,
	`project_id` text,
	`before` text,
	`after` text NOT NULL,
	`occurred_at` integer,
	`observed_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `events_transition` ON `events` (`transition_key`);--> statement-breakpoint
CREATE INDEX `events_project` ON `events` (`project_id`,`seq`);--> statement-breakpoint
CREATE INDEX `events_item` ON `events` (`item_id`,`seq`);--> statement-breakpoint
CREATE INDEX `events_observed` ON `events` (`observed_at`);--> statement-breakpoint
CREATE TABLE `grants` (
	`connection_id` text PRIMARY KEY NOT NULL,
	`ciphertext` text NOT NULL,
	`nonce` text NOT NULL,
	`key_version` integer NOT NULL,
	`expires_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	`refresh_lease_until` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `items` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`kind` text NOT NULL,
	`native_key` text NOT NULL,
	`parent_key` text,
	`container_key` text,
	`project_id` text,
	`title` text,
	`native_state` text NOT NULL,
	`state` text NOT NULL,
	`delivery` text,
	`reasons` text DEFAULT '[]' NOT NULL,
	`attention_rank` integer,
	`attention_since` integer,
	`evidence` text DEFAULT '{}' NOT NULL,
	`url` text,
	`due_date` text,
	`source_updated_at` integer,
	`completed_at` integer,
	`observed_at` integer NOT NULL,
	`retired_at` integer,
	`digest` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `items_identity` ON `items` (`connection_id`,`kind`,`native_key`);--> statement-breakpoint
CREATE INDEX `items_project_state` ON `items` (`project_id`,`state`);--> statement-breakpoint
CREATE INDEX `items_attention` ON `items` (`attention_rank`,`attention_since`);--> statement-breakpoint
CREATE INDEX `items_state` ON `items` (`state`,`observed_at`);--> statement-breakpoint
CREATE INDEX `items_due` ON `items` (`due_date`);--> statement-breakpoint
CREATE INDEX `items_parent` ON `items` (`connection_id`,`parent_key`);--> statement-breakpoint
CREATE INDEX `items_retired` ON `items` (`retired_at`);--> statement-breakpoint
CREATE TABLE `lease_guard` (
	`id` integer PRIMARY KEY NOT NULL,
	`ok` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `memberships` (
	`scope_id` text NOT NULL,
	`item_id` text NOT NULL,
	`generation` integer NOT NULL,
	PRIMARY KEY(`scope_id`, `item_id`),
	FOREIGN KEY (`scope_id`) REFERENCES `sync_scopes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `memberships_item` ON `memberships` (`item_id`);--> statement-breakpoint
CREATE TABLE `oauth_sessions` (
	`state_hash` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`owner_hash` text NOT NULL,
	`ciphertext` text NOT NULL,
	`nonce` text NOT NULL,
	`key_version` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `outcomes` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`item_id` text NOT NULL,
	`execution_key` text NOT NULL,
	`project_id` text,
	`state` text NOT NULL,
	`delivery` text,
	`completed_at` integer,
	`observed_at` integer NOT NULL,
	`sort_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outcomes_execution` ON `outcomes` (`item_id`,`execution_key`);--> statement-breakpoint
CREATE INDEX `outcomes_sort` ON `outcomes` (`sort_at`,`id`);--> statement-breakpoint
CREATE INDEX `outcomes_project` ON `outcomes` (`project_id`,`sort_at`);--> statement-breakpoint
CREATE TABLE `pins` (
	`item_id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`kind` text NOT NULL,
	`pinned_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `plan_days` (
	`connection_id` text NOT NULL,
	`date` text NOT NULL,
	`timer_known` integer DEFAULT 0 NOT NULL,
	`timer_task_key` text,
	`timer_started_at` integer,
	`tracked_seconds` integer,
	`digest` text NOT NULL,
	`observed_at` integer NOT NULL,
	PRIMARY KEY(`connection_id`, `date`),
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `plan_entries` (
	`connection_id` text NOT NULL,
	`date` text NOT NULL,
	`task_key` text NOT NULL,
	`selected` integer NOT NULL,
	`position` integer NOT NULL,
	`block` text NOT NULL,
	PRIMARY KEY(`connection_id`, `date`, `task_key`),
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `project_links` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`identity_type` text NOT NULL,
	`native_id` text NOT NULL,
	`label` text,
	`slug` text,
	`project_id` text,
	`explicit` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_links_identity` ON `project_links` (`connection_id`,`identity_type`,`native_id`);--> statement-breakpoint
CREATE INDEX `project_links_project` ON `project_links` (`project_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `read_positions` (
	`feed` text PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`owner_zone` text DEFAULT 'UTC' NOT NULL,
	`planning_zone` text DEFAULT 'UTC' NOT NULL,
	`theme` text DEFAULT 'system' NOT NULL,
	`title_policy` text DEFAULT 'alias' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`projection_revision` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`scope_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`duration_ms` integer NOT NULL,
	`outcome` text NOT NULL,
	`calls` integer NOT NULL,
	`bytes` integer NOT NULL,
	`rows_seen` integer NOT NULL,
	`rows_changed` integer NOT NULL,
	`retry_class` text
);
--> statement-breakpoint
CREATE INDEX `sync_runs_started` ON `sync_runs` (`started_at`);--> statement-breakpoint
CREATE TABLE `sync_scopes` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`scope` text NOT NULL,
	`target` text DEFAULT '' NOT NULL,
	`cursor` text,
	`generation` integer DEFAULT 0 NOT NULL,
	`lease_token` text,
	`lease_expires_at` integer DEFAULT 0 NOT NULL,
	`last_attempt_at` integer,
	`last_success_at` integer,
	`last_complete_at` integer,
	`next_attempt_at` integer DEFAULT 0 NOT NULL,
	`extent` text DEFAULT 'partial' NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`error_code` text,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_scopes_identity` ON `sync_scopes` (`connection_id`,`scope`,`target`);--> statement-breakpoint
CREATE INDEX `sync_scopes_due` ON `sync_scopes` (`next_attempt_at`);