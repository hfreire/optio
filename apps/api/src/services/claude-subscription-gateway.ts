/** The `ANTHROPIC_API_KEY` value that says the gateway holds the subscription token. */
const HELD_BY_GATEWAY = "held-by-gateway";

const OTHER_SIGN_INS = [
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];

/**
 * The env that sends a Claude subscription run through the deployment's
 * gateway, which forwards the run's own OAuth token to Anthropic or adds the
 * one it holds. Empty for any other run. Pass everything the agent will see,
 * its pod's env included: the gateway's headers carry a key, which must not
 * follow a base URL the run chose itself.
 */
export function claudeSubscriptionGatewayEnv(
  agentType: string,
  env: Readonly<Record<string, string>>,
): Record<string, string> {
  const baseUrl = process.env.OPTIO_CLAUDE_SUBSCRIPTION_BASE_URL;
  if (!baseUrl || agentType !== "claude-code") return {};
  const usesSubscription = env.ANTHROPIC_API_KEY
    ? env.ANTHROPIC_API_KEY === HELD_BY_GATEWAY
    : Boolean(env.CLAUDE_CODE_OAUTH_TOKEN);
  if (!usesSubscription) return {};
  if (OTHER_SIGN_INS.some((name) => env[name])) return {};
  const headers = [env.ANTHROPIC_CUSTOM_HEADERS, process.env.OPTIO_CLAUDE_SUBSCRIPTION_HEADERS]
    .filter(Boolean)
    .join("\n");
  return {
    ANTHROPIC_BASE_URL: baseUrl,
    ...(headers ? { ANTHROPIC_CUSTOM_HEADERS: headers } : {}),
  };
}
