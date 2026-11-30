CREATE TABLE "device_patches" (
	"node_id" text NOT NULL,
	"patch_key" text NOT NULL,
	"package_id" text NOT NULL,
	"title" text NOT NULL,
	"kb" text,
	"category" text NOT NULL,
	"severity" text,
	"version" text,
	"from_version" text,
	"size_bytes" bigint,
	"released_at" timestamp with time zone,
	"status" text DEFAULT 'missing' NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"installed_at" timestamp with time zone,
	"last_error" text,
	CONSTRAINT "device_patches_node_id_patch_key_pk" PRIMARY KEY("node_id","patch_key")
);
--> statement-breakpoint
CREATE TABLE "patch_approvals" (
	"patch_key" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"title" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patch_device_state" (
	"node_id" text PRIMARY KEY NOT NULL,
	"manager" text NOT NULL,
	"last_scan_at" timestamp with time zone,
	"last_scan_error" text,
	"last_error_at" timestamp with time zone,
	"reboot_required" boolean DEFAULT false NOT NULL,
	"last_install_at" timestamp with time zone,
	"last_window_key" text
);
--> statement-breakpoint
CREATE TABLE "patch_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"device_name" text NOT NULL,
	"kind" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"only_keys" jsonb,
	"reboot" boolean DEFAULT false NOT NULL,
	"reboot_required" boolean DEFAULT false NOT NULL,
	"rebooted" boolean DEFAULT false NOT NULL,
	"message" text,
	"requested_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "patch_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"customer_id" uuid,
	"site_id" uuid,
	"auto_approve" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"scan_interval_hours" integer DEFAULT 12 NOT NULL,
	"install_days" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"install_time" text DEFAULT '03:00' NOT NULL,
	"window_hours" integer DEFAULT 3 NOT NULL,
	"reboot_mode" text DEFAULT 'if-required' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "patch_policies" ADD CONSTRAINT "patch_policies_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patch_policies" ADD CONSTRAINT "patch_policies_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "device_patches_key_idx" ON "device_patches" USING btree ("patch_key");--> statement-breakpoint
CREATE INDEX "patch_jobs_node_idx" ON "patch_jobs" USING btree ("node_id");--> statement-breakpoint
CREATE INDEX "patch_jobs_created_idx" ON "patch_jobs" USING btree ("created_at");