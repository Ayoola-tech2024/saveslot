// What the client does with a refusal for now (`rate_limited`, `unavailable` with `retry_after`)
// and with a refusal for a name (`unknown_table`, `unknown_field`), against a stand-in server.

import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ContractCallError, createClient } from "./index.ts";

const TOKEN = `sls_${"a".repeat(43)}`;

interface Answer {
  status: number;
  body: unknown;
  retryAfter?: number;
}

let dir: string;
let server: Server;
let socketPath: string;
/** The answers still to give, in order; once they run out, 200 `{}`. */
let answers: Answer[] = [];
/** When each request came, in milliseconds, and what it asked for. */
let seen: Array<{ at: number; url: string; body: string }> = [];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "saveslot-client-retry-"));
  socketPath = join(dir, "s.sock");
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({
        at: performance.now(),
        url: `${req.method} ${req.url}`,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      const a = answers.shift() ?? { status: 200, body: {} };
      res.writeHead(a.status, {
        "content-type": "application/json",
        ...(a.retryAfter !== undefined ? { "retry-after": String(a.retryAfter) } : {}),
      });
      res.end(JSON.stringify(a.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  answers = [];
  seen = [];
});

const rateLimited = (seconds: number): Answer => ({
  status: 429,
  retryAfter: seconds,
  body: {
    error: { code: "rate_limited", reason: "quota", message: "too many", retry_after: seconds },
  },
});
const unknownTable: Answer = {
  status: 404,
  body: { error: { code: "unknown_table", name: "expens", nearest: ["expenses"], message: "no" } },
};

describe("a refusal for now", () => {
  it("is sent again after the Retry-After the service gave", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [rateLimited(1), { status: 200, body: { rows: [] } }];
    await expect(client.query({ table: "expenses" })).resolves.toEqual({ rows: [] });
    expect(seen).toHaveLength(2);
    expect((seen[1]?.at ?? 0) - (seen[0]?.at ?? 0)).toBeGreaterThanOrEqual(950);
  });

  it("is sent again at most three times, then thrown", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [rateLimited(0), rateLimited(0), rateLimited(0), rateLimited(0), rateLimited(0)];
    const e = await client.logEnd().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ContractCallError);
    expect((e as ContractCallError).code).toBe("rate_limited");
    expect(seen).toHaveLength(4);
  });

  it("is thrown at once when the service asks for a longer wait than the client waits", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [rateLimited(120)];
    await expect(client.logEnd()).rejects.toMatchObject({ code: "rate_limited" });
    expect(seen).toHaveLength(1);
  });

  it("is a rate limit after a short backoff when it gives no wait", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [
      { status: 429, body: { error: { code: "rate_limited", reason: "quota", message: "no" } } },
    ];
    await expect(client.logEnd()).resolves.toEqual({});
    expect(seen).toHaveLength(2);
  });

  it("is an unavailable only when it says when to try again", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [
      {
        status: 503,
        retryAfter: 0,
        body: { error: { code: "unavailable", reason: "busy", retry_after: 0 } },
      },
    ];
    await expect(client.logEnd()).resolves.toEqual({});
    expect(seen).toHaveLength(2);

    seen = [];
    answers = [
      { status: 503, body: { error: { code: "unavailable", reason: "linked_not_configured" } } },
    ];
    await expect(client.logEnd()).rejects.toMatchObject({ code: "unavailable" });
    expect(seen).toHaveLength(1);
  });

  it("is not another error", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [{ status: 400, body: { error: { code: "invalid_argument", reason: "malformed" } } }];
    await expect(client.logEnd()).rejects.toMatchObject({ code: "invalid_argument" });
    expect(seen).toHaveLength(1);
  });
});

describe("a refusal for a name", () => {
  it("is not sent again unchanged by the same client", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [unknownTable];
    await expect(client.query({ table: "expens" })).rejects.toMatchObject({
      code: "unknown_table",
    });
    await expect(client.query({ table: "expens" })).rejects.toMatchObject({
      code: "unknown_table",
    });
    expect(seen).toHaveLength(1);
    // Another request is sent: the name corrected, or another client.
    await expect(client.query({ table: "expenses" })).resolves.toEqual({});
    answers = [unknownTable];
    const other = createClient({ socketPath, token: TOKEN });
    await expect(other.query({ table: "expens" })).rejects.toMatchObject({ code: "unknown_table" });
    expect(seen).toHaveLength(3);
  });

  it("is sent again once the client has changed a schema", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [
      {
        status: 404,
        body: {
          error: { code: "unknown_field", name: "price", nearest: ["amount"], message: "no" },
        },
      },
    ];
    await expect(client.query({ table: "expenses", fields: ["price"] })).rejects.toMatchObject({
      code: "unknown_field",
    });
    await client.schemaDraft({ document: { slot: "ledger" } } as never);
    await expect(client.query({ table: "expenses", fields: ["price"] })).resolves.toEqual({});
    expect(seen.map((s) => s.url)).toEqual(["POST /v1/query", "POST /v1/drafts", "POST /v1/query"]);
  });
});
