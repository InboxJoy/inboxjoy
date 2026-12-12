import type { FastifyInstance } from "fastify";
import { estimateInboxReadiness, scanWithSpamAssassin, type SpamAssassinResult } from "./spamassassin.js";

const maximumSubjectLength = 998;
const maximumBodyBytes = 200_000;

type SpamCheckInput = { subject: string; body: string; fromEmail?: string };
type SpamCheckDependencies = {
  host: string;
  port: number;
  scan?: (input: SpamCheckInput) => Promise<SpamAssassinResult>;
};

function parseInput(value: unknown): SpamCheckInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.subject !== "string" || body.subject.length > maximumSubjectLength) return null;
  if (typeof body.body !== "string" || Buffer.byteLength(body.body, "utf8") > maximumBodyBytes) return null;
  if (body.fromEmail !== undefined && (typeof body.fromEmail !== "string" || body.fromEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.fromEmail))) return null;
  return { subject: body.subject, body: body.body, ...(typeof body.fromEmail === "string" ? { fromEmail: body.fromEmail } : {}) };
}

export function registerDeliverabilityRoutes(app: FastifyInstance, dependencies: SpamCheckDependencies): void {
  const scan = dependencies.scan ?? ((input) => scanWithSpamAssassin(input, dependencies));
  app.post<{ Body: unknown }>("/v1/deliverability/spam-check", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const input = parseInput(request.body);
    if (!input) return reply.code(400).send({ error: "Provide a subject and message body within the supported size limits." });
    try {
      const spamAssassin = await scan(input);
      return {
        spamAssassin,
        readiness: estimateInboxReadiness({ subject: input.subject, body: input.body, spamAssassin }),
        disclaimer: "Content-only heuristic. It is not a probability or a prediction of actual inbox placement.",
      };
    } catch (error) {
      request.log.warn({ err: error }, "SpamAssassin scan failed");
      return reply.code(503).send({ error: "SpamAssassin is temporarily unavailable. Your draft has not been changed." });
    }
  });
}
