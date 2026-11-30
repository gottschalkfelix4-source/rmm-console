CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"device_name" text NOT NULL,
	"rule_id" uuid,
	"rule_name" text NOT NULL,
	"check_type" text NOT NULL,
	"severity" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"message" text NOT NULL,
	"value" real,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"acknowledged_by" text,
	"acknowledged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "check_states" (
	"node_id" text NOT NULL,
	"rule_id" uuid NOT NULL,
	"state" text NOT NULL,
	"value" real,
	"detail" text,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "check_states_node_id_rule_id_pk" PRIMARY KEY("node_id","rule_id")
);
--> statement-breakpoint
CREATE TABLE "device_metrics" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"node_id" text NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"cpu" real,
	"memory" real,
	"disks" jsonb
);
--> statement-breakpoint
CREATE TABLE "monitor_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"check_type" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"customer_id" uuid,
	"site_id" uuid,
	"warn_threshold" real,
	"fail_threshold" real,
	"duration_minutes" integer DEFAULT 5 NOT NULL,
	"notify" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"target" text NOT NULL,
	"min_severity" text DEFAULT 'failed' NOT NULL,
	"notify_resolved" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_rule_id_monitor_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."monitor_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_states" ADD CONSTRAINT "check_states_rule_id_monitor_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."monitor_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitor_rules" ADD CONSTRAINT "monitor_rules_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitor_rules" ADD CONSTRAINT "monitor_rules_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alerts_status_idx" ON "alerts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "alerts_node_idx" ON "alerts" USING btree ("node_id");--> statement-breakpoint
CREATE INDEX "device_metrics_node_ts_idx" ON "device_metrics" USING btree ("node_id","ts");