import { describe, expect, it } from "vitest";
import { campaignMime, replyMime } from "../src/index.js";

const base = { from: "rbakos@example.com", to: "lead@example.com", subject: "Hi", body: "Hello", messageId: "<a@example.com>" };
const campaign = { ...base, unsubscribeUrl: "https://example.com/u" };
const fromOf = (mime: string) => mime.split("\r\nTo: ")[0];

describe("sender name", () => {
  it("adds the name to campaign and reply messages", () => {
    expect(fromOf(campaignMime({ ...campaign, fromName: "Rich Bakos" }))).toBe('From: "Rich Bakos" <rbakos@example.com>');
    expect(fromOf(replyMime({ ...base, fromName: "Rich Bakos" }))).toBe('From: "Rich Bakos" <rbakos@example.com>');
  });
  it("leaves the address bare without a usable name", () => {
    for (const fromName of [undefined, "  ", "rbakos@example.com"]) {
      expect(fromOf(campaignMime({ ...campaign, fromName }))).toBe("From: rbakos@example.com");
    }
  });
  it("blocks header injection and escapes quotes", () => {
    const mime = campaignMime({ ...campaign, fromName: 'A "B"\r\nBcc: x' });
    expect(fromOf(mime)).toBe('From: "A \\"B\\" Bcc: x" <rbakos@example.com>');
  });
  it("encodes non-ASCII names", () => {
    expect(fromOf(campaignMime({ ...campaign, fromName: "José" }))).toBe(`From: =?UTF-8?B?${Buffer.from("José").toString("base64")}?= <rbakos@example.com>`);
  });
});
