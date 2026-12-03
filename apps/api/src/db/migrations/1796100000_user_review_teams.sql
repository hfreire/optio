-- GitHub teams (org/slug) whose review requests count as asking this user in
-- the pull-request panel. Null = none: team requests are opt-in.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "review_teams" jsonb;
