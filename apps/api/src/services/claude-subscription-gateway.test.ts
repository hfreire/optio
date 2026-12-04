import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claudeSubscriptionGatewayEnv } from "./claude-subscription-gateway.js";

const GATEWAY = "http://litellm:4000";
const HEADERS = "x-litellm-api-key: Bearer sk-gateway";
const subscription = { CLAUDE_CODE_OAUTH_TOKEN: "oauth" };

beforeEach(() => {
  vi.stubEnv("OPTIO_CLAUDE_SUBSCRIPTION_BASE_URL", GATEWAY);
  vi.stubEnv("OPTIO_CLAUDE_SUBSCRIPTION_HEADERS", HEADERS);
});
afterEach(() => vi.unstubAllEnvs());

describe("claudeSubscriptionGatewayEnv", () => {
  it("sends a subscription run through the gateway", () => {
    expect(claudeSubscriptionGatewayEnv("claude-code", subscription)).toEqual({
      ANTHROPIC_BASE_URL: GATEWAY,
      ANTHROPIC_CUSTOM_HEADERS: HEADERS,
    });
  });

  it("sends a run whose API key says the gateway holds the token", () => {
    expect(
      claudeSubscriptionGatewayEnv("claude-code", { ANTHROPIC_API_KEY: "held-by-gateway" }),
    ).toEqual({ ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_CUSTOM_HEADERS: HEADERS });
  });

  it("works with a gateway that needs no headers", () => {
    vi.stubEnv("OPTIO_CLAUDE_SUBSCRIPTION_HEADERS", "");
    expect(claudeSubscriptionGatewayEnv("claude-code", subscription)).toEqual({
      ANTHROPIC_BASE_URL: GATEWAY,
    });
  });

  it("keeps headers the run already sends", () => {
    expect(
      claudeSubscriptionGatewayEnv("claude-code", {
        ...subscription,
        ANTHROPIC_CUSTOM_HEADERS: "x-team: a",
      }).ANTHROPIC_CUSTOM_HEADERS,
    ).toBe(`x-team: a\n${HEADERS}`);
  });

  it("changes nothing when no gateway is configured", () => {
    vi.stubEnv("OPTIO_CLAUDE_SUBSCRIPTION_BASE_URL", "");
    expect(claudeSubscriptionGatewayEnv("claude-code", subscription)).toEqual({});
  });

  it.each([
    ["no subscription token", "claude-code", {}],
    ["an API key", "claude-code", { ANTHROPIC_API_KEY: "k" }],
    ["both an API key and a token", "claude-code", { ...subscription, ANTHROPIC_API_KEY: "k" }],
    ["a gateway token", "claude-code", { ...subscription, ANTHROPIC_AUTH_TOKEN: "t" }],
    ["its own base URL", "claude-code", { ...subscription, ANTHROPIC_BASE_URL: "http://other" }],
    ["Bedrock", "claude-code", { ...subscription, CLAUDE_CODE_USE_BEDROCK: "1" }],
    ["Vertex", "claude-code", { ...subscription, CLAUDE_CODE_USE_VERTEX: "1" }],
    ["Foundry", "claude-code", { ...subscription, CLAUDE_CODE_USE_FOUNDRY: "1" }],
    ["another agent", "opencode", subscription],
  ])("leaves a run with %s alone", (_what, agentType, env) => {
    expect(claudeSubscriptionGatewayEnv(agentType, env)).toEqual({});
  });
});
