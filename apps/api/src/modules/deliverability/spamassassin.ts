import { createConnection } from "node:net";

const maximumMessageBytes = 204_000;
const maximumResponseBytes = 1_000_000;

export type SpamAssassinResult = {
  score: number;
  threshold: number;
  isSpam: boolean;
};

export type InboxReadiness = {
  score: number;
  findings: string[];
};

export function parseSpamAssassinResponse(response: string): SpamAssassinResult {
  const [headers = ""] = response.split(/\r?\n\r?\n/, 1);
  const statusLine = headers.split(/\r?\n/, 1)[0] ?? "";
  if (!/^SPAMD\/\d+(?:\.\d+)?\s+0(?:\s|$)/i.test(statusLine)) {
    throw new Error("SpamAssassin returned an unsuccessful response.");
  }

  const spamLine = headers.split(/\r?\n/).find((line) => /^Spam:/i.test(line));
  const match = spamLine && /^Spam:\s*(True|False)\s*;\s*(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/i.exec(spamLine);
  if (!match) throw new Error("SpamAssassin returned an invalid score.");

  const score = Number(match[2]);
  const threshold = Number(match[3]);
  if (!Number.isFinite(score) || !Number.isFinite(threshold)) throw new Error("SpamAssassin returned a non-numeric score.");
  return { score, threshold, isSpam: match[1]!.toLowerCase() === "true" };
}

export function estimateInboxReadiness(input: {
  subject: string;
  body: string;
  spamAssassin: SpamAssassinResult;
}): InboxReadiness {
  const findings: string[] = [];
  let penalty = Math.min(45, Math.max(0, input.spamAssassin.score) * 6);
  const text = `${input.subject}\n${input.body}`;

  const promotionalPhrases = /\b(?:act now|buy now|click here|free money|guaranteed|limited time|risk free|winner)\b/gi;
  const phraseMatches = text.match(promotionalPhrases) ?? [];
  if (phraseMatches.length) {
    penalty += Math.min(24, phraseMatches.length * 8);
    findings.push("Contains common promotional or urgency phrases.");
  }
  if (/[!?]{3,}/.test(text) || /\b[A-Z]{8,}\b/.test(text)) {
    penalty += 10;
    findings.push("Uses repeated punctuation or all-caps wording.");
  }
  const urlCount = (text.match(/https?:\/\//gi) ?? []).length;
  if (urlCount > 2) {
    penalty += 10;
    findings.push("Contains more than two URLs.");
  }
  if (input.body.trim() && input.body.trim().split(/\s+/).length < 8) {
    penalty += 10;
    findings.push("Message body is very short.");
  }

  return { score: Math.max(0, Math.min(100, 100 - Math.round(penalty))), findings };
}

function buildMessage(input: { subject: string; body: string; fromEmail?: string }): Buffer {
  const subject = input.subject.replace(/[\r\n]+/g, " ").trim();
  const from = input.fromEmail ?? "sender@example.com";
  if (/[\r\n]/.test(from)) throw new Error("Sender address contains invalid header characters.");
  return Buffer.from(
    `From: ${from}\r\nTo: recipient@example.com\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${input.body}`,
    "utf8",
  );
}

export function scanWithSpamAssassin(
  input: { subject: string; body: string; fromEmail?: string },
  options: { host: string; port: number; timeoutMs?: number },
): Promise<SpamAssassinResult> {
  const message = buildMessage(input);
  if (message.byteLength > maximumMessageBytes) throw new Error("Message is too large to scan.");

  const request = Buffer.concat([
    Buffer.from(`REPORT SPAMC/1.5\r\nContent-length: ${message.byteLength}\r\nConnection: close\r\n\r\n`, "ascii"),
    message,
  ]);
  const timeoutMs = options.timeoutMs ?? 8_000;

  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: options.host, port: options.port });
    const chunks: Buffer[] = [];
    let responseBytes = 0;
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(error);
    };

    socket.setTimeout(timeoutMs, () => fail(new Error("SpamAssassin request timed out.")));
    socket.once("connect", () => socket.write(request));
    socket.on("data", (chunk: Buffer) => {
      responseBytes += chunk.byteLength;
      if (responseBytes > maximumResponseBytes) {
        fail(new Error("SpamAssassin response exceeded the size limit."));
        return;
      }
      chunks.push(chunk);
    });
    socket.once("error", (error) => fail(error));
    socket.once("end", () => {
      if (settled) return;
      settled = true;
      try {
        resolve(parseSpamAssassinResponse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
  });
}
