import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { approvalGate, type Prompt } from "../src/approval.ts";

test("a pending approval cannot be replaced, replayed, used after expiry or survive disconnect", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const session = new AbortController();
  const request = () => ({
    deviceId: randomUUID(), sessionId: randomUUID(), requestId: randomUUID(), expiresAt: Date.now() + 1000,
    operation: { tool: "list_bookmarks" as const, limit: 1 },
  });
  const prompts: Prompt[] = [];
  const gate = approvalGate(prompt => { if (prompt) prompts.push(prompt); });
  const first = gate.ask(request(), session.signal);
  assert.equal(await gate.ask(request(), session.signal), false);
  assert.equal(prompts.length, 1);
  t.mock.timers.tick(1000);
  assert.equal(await first, false);
  const next = gate.ask(request(), session.signal);
  gate.decide(prompts[0]!.id, true);
  session.abort();
  gate.decide(prompts[1]!.id, true);
  assert.equal(await next, false);
});
