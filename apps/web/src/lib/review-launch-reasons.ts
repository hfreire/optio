/** Labels for a review run's `launchReason`. */
export const LAUNCH_REASONS: Record<string, string | undefined> = {
  new_pr: "New PR",
  new_commits: "New commits",
  ci_finished: "CI finished",
  thread_reply: "Thread reply",
  requested: "Requested in Optio",
  controller: "Requested by an agent",
  trigger: "Started by a trigger",
};
