import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import { registerDeliverabilityRoutes } from "./index.js";
import { estimateInboxReadiness, parseSpamAssassinResponse, scanWithSpamAssassin } from "./spamassassin.js";

describe("SpamAssassin response parsing", () => {
  it("reads score, threshold, and spam classification", () => {
    expect(parseSpamAssassinResponse("SPAMD/1.5 0 EX_OK\r\nSpam: False ; 1.2 / 5.0\r\nContent-length: 0\r\n\r\n"))
      .toEqual({ score: 1.2, threshold: 5, isSpam: false });
  });

  it("rejects unsuccessful or malformed responses", () => {
    expect(() => parseSpamAssassinResponse("SPAMD/1.5 1 EX_UNAVAILABLE\r\n\r\n")).toThrow("unsuccessful");
    expect(() => parseSpamAssassinResponse("SPAMD/1.5 0 EX_OK\r\n\r\n")).toThrow("invalid score");
  });
});

describe("inbox readiness estimate", () => {
  it("reduces the heuristic score for SpamAssassin hits and risky copy patterns", () => {
    const result = estimateInboxReadiness({
      subject: "ACT NOW!!!",
      body: "Guaranteed winner. Buy now at https://one.example https://two.example https://three.example",
      spamAssassin: { score: 4, threshold: 5, isSpam: false },
    });
    expect(result.score).toBeLessThan(60);
    expect(result.findings.length).toBeGreaterThan(1);
  });

  it("returns a clean, high heuristic score for ordinary copy", () => {
    expect(estimateInboxReadiness({
      subject: "Question about the launch",
      body: "Hi Alex, I saw your product update and wanted to ask how the team is approaching onboarding this quarter.",
      spamAssassin: { score: 0, threshold: 5, isSpam: false },
    })).toEqual({ score: 100, findings: [] });
  });
});

describe("SpamAssassin client and route", () => {
  const servers: Array<ReturnType<typeof createServer>> = [];
  const apps: Array<ReturnType<typeof Fastify>> = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  });

  it("sends a bounded SpamAssassin request and parses its reply", async () => {
    let requestText = "";
    const server = createServer((socket) => {
      let replied = false;
      let request = Buffer.alloc(0);
      socket.on("data", (chunk) => {
        request = Buffer.concat([request, chunk]);
        const headersEnd = request.indexOf(Buffer.from("\r\n\r\n"));
        if (headersEnd === -1) return;
        const headers = request.subarray(0, headersEnd).toString("ascii");
        const contentLength = Number(/^Content-length:\s*(\d+)/im.exec(headers)?.[1]);
        if (!replied && Number.isFinite(contentLength) && request.byteLength >= headersEnd + 4 + contentLength) {
          replied = true;
          requestText = request.toString("utf8");
          socket.end("SPAMD/1.5 0 EX_OK\r\nSpam: True ; 6.4 / 5.0\r\nContent-length: 0\r\n\r\n");
        }
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind.");

    await expect(scanWithSpamAssassin({ subject: "A test", body: "Message body" }, {
      host: "127.0.0.1",
      port: address.port,
    })).resolves.toEqual({ score: 6.4, threshold: 5, isSpam: true });
    expect(requestText).toContain("REPORT SPAMC/1.5");
    expect(requestText).toContain("Subject: A test");
    expect(requestText).toContain("Message body");
  });

  it("validates requests and reports scanner outages", async () => {
    const app = Fastify({ logger: false });
    apps.push(app);
    registerDeliverabilityRoutes(app, {
      host: "unused",
      port: 783,
      scan: async () => ({ score: 0.1, threshold: 5, isSpam: false }),
    });
    await app.ready();

    const invalid = await app.inject({ method: "POST", url: "/v1/deliverability/spam-check", payload: { subject: "Missing body" } });
    expect(invalid.statusCode).toBe(400);
    const invalidSender = await app.inject({
      method: "POST",
      url: "/v1/deliverability/spam-check",
      payload: { subject: "A test", body: "A body", fromEmail: "sender@example.com\r\nX-Forged: yes" },
    });
    expect(invalidSender.statusCode).toBe(400);

    const valid = await app.inject({
      method: "POST",
      url: "/v1/deliverability/spam-check",
      payload: { subject: "A test", body: "A message body with enough words to avoid the short message warning." },
    });
    expect(valid.statusCode).toBe(200);
    expect(valid.json()).toMatchObject({
      spamAssassin: { score: 0.1, threshold: 5, isSpam: false },
      readiness: { score: 99 },
    });

    const unavailableApp = Fastify({ logger: false });
    apps.push(unavailableApp);
    registerDeliverabilityRoutes(unavailableApp, {
      host: "unused",
      port: 783,
      scan: async () => { throw new Error("scanner down"); },
    });
    await unavailableApp.ready();
    const unavailable = await unavailableApp.inject({
      method: "POST",
      url: "/v1/deliverability/spam-check",
      payload: { subject: "A test", body: "A message body." },
    });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json().error).toMatch(/temporarily unavailable/);
  });
});
