ALTER TABLE "mcp_servers" ALTER COLUMN "command" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD COLUMN IF NOT EXISTS "url" text;
--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD COLUMN IF NOT EXISTS "headers" jsonb;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "mcp_servers" ADD CONSTRAINT "mcp_servers_transport_check" CHECK (("command" IS NOT NULL) <> ("url" IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
