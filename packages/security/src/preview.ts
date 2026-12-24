import { z } from "zod";
import { DEFAULT_LIMIT, MAX_LIMIT, MAX_QUERY_LENGTH } from "@browseriq/shared";

export const HUB = "browseriqpreview";
export const MAX_FRAME = 64 * 1024;
export const HEARTBEAT_MS = 20_000;
export const LEASE_MS = 300_000;
const binding = { deviceId: z.uuidv4(), sessionId: z.uuidv4() };
export const grantSchema = z.strictObject({
  ...binding, expiresAt: z.int().positive(),
  url: z.url().refine(value => {
    const url = new URL(value);
    return url.protocol === "wss:" && /^[a-z0-9-]+\.webpubsub\.azure\.com$/.test(url.host) &&
      url.pathname === `/client/hubs/${HUB}` && !url.username && !url.password &&
      !!url.searchParams.get("access_token");
  }),
});
export type Grant = z.infer<typeof grantSchema>;

const limit = z.int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT);
const handle = z.uuidv4().describe("Opaque bookmark ID from a recent BrowserIQ result.");
export const searchInput = z.strictObject({ query: z.string().max(MAX_QUERY_LENGTH).trim().min(1), limit });
export const listInput = z.strictObject({ limit });
export const getInput = z.strictObject({ id: handle });
export const requestSchema = z.strictObject({
  ...binding, requestId: z.uuidv4(), expiresAt: z.int().positive(),
  operation: z.discriminatedUnion("tool", [
    searchInput.extend({ tool: z.literal("search_bookmarks") }),
    listInput.extend({ tool: z.literal("list_bookmarks") }),
    getInput.extend({ tool: z.literal("get_bookmark") }),
  ]),
});
export const outputSchema = z.strictObject({
  bookmarks: z.array(z.strictObject({
    id: handle,
    title: z.string().max(512),
    url: z.string().max(2048).refine(value => {
      const url = URL.parse(value);
      return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
    }),
  })).max(MAX_LIMIT),
  truncated: z.boolean(),
});
export const replySchema = z.strictObject({
  ...binding, requestId: z.uuidv4(), result: z.union([outputSchema, z.literal("denied")]),
});
const heartbeat = z.strictObject({ ...binding, heartbeat: z.int().nonnegative() });
export const eventSchema = z.union([heartbeat, replySchema.extend({ expiresAt: z.int().positive() })]);
const receipt = z.strictObject({
  ...binding, requestId: z.uuidv4(), expiresAt: z.int().positive(), received: z.literal(true),
});
export const incomingSchema = z.union([heartbeat, requestSchema, receipt]);
export type RelayRequest = z.infer<typeof requestSchema>;

export function syntheticTree() {
  return [
    { id: crypto.randomUUID(), title: "Foundry documentation", url: "https://foundry.example/" },
    { id: crypto.randomUUID(), title: "MCP authentication", url: "https://mcp.example/auth" },
    { id: crypto.randomUUID(), title: "Azure documentation", url: "https://azure.example/" },
  ];
}
