import { describe, expect, it } from "vitest";
import { isHttpUrl, mcpServerDetail, parseKeyValueLines } from "./mcp-server";

describe("mcpServerDetail", () => {
  it("shows an HTTP server's url and a stdio server's command line", () => {
    expect(mcpServerDetail({ url: "http://mcp.ai:8080/mcp" })).toBe("http://mcp.ai:8080/mcp");
    expect(mcpServerDetail({ command: "npx", args: ["-y", "pkg"] })).toBe("npx -y pkg");
    expect(mcpServerDetail({ command: "docs-mcp" })).toBe("docs-mcp");
  });
});

describe("parseKeyValueLines", () => {
  it("reads KEY=VALUE lines, keeping '=' inside values and skipping blanks and bad lines", () => {
    expect(parseKeyValueLines("A=1\n\n B = x=y \n=nokey\nplain")).toEqual({ A: "1", B: "x=y" });
  });
});

describe("isHttpUrl", () => {
  it("accepts only http and https URLs", () => {
    expect(isHttpUrl("http://a/mcp")).toBe(true);
    expect(isHttpUrl("https://a/mcp")).toBe(true);
    expect(isHttpUrl("ftp://a")).toBe(false);
    expect(isHttpUrl("nope")).toBe(false);
  });
});
