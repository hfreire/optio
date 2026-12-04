import { z } from "zod";

export const mcpUrlSchema = z
  .string()
  .url()
  .refine((value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol), {
    message: "Must be an http: or https: URL",
  })
  .describe("Streamable-HTTP MCP endpoint (http: or https:)");

export const mcpHeadersSchema = z
  .record(z.string())
  .describe("Request headers; values may be `${{SECRET_NAME}}` references");

type TransportFields = {
  command?: unknown;
  args?: unknown;
  env?: unknown;
  installCommand?: unknown;
  url?: unknown;
  headers?: unknown;
};

const present = (value: unknown) => value !== undefined && value !== null;

/** Adds issues unless the fields describe one transport: command (stdio) or url (HTTP). */
export function checkTransport(
  fields: TransportFields,
  ctx: z.RefinementCtx,
  { requireOne }: { requireOne: boolean },
): void {
  const stdio = ["command", "args", "env", "installCommand"].filter((k) =>
    present(fields[k as keyof TransportFields]),
  );
  const http = ["url", "headers"].filter((k) => present(fields[k as keyof TransportFields]));
  if (stdio.length > 0 && http.length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `A stdio server (${stdio.join(", ")}) cannot also set ${http.join(", ")}`,
    });
  } else if (requireOne && !present(fields.command) && !present(fields.url)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "One of command and url is required" });
  }
}
