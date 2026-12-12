import { loadAppEnv } from "@inboxjoy/config";
import { describe, expect, it } from "vitest";

describe("SpamAssassin environment", () => {
  const parse = (overrides: NodeJS.ProcessEnv = {}) => loadAppEnv({ DATABASE_URL: "postgresql://localhost/inboxjoy_test", ...overrides });

  it("provides local daemon defaults and validates configured host and port", () => {
    expect(parse()).toMatchObject({ SPAMD_HOST: "127.0.0.1", SPAMD_PORT: 783 });
    expect(parse({ SPAMD_HOST: " spamd ", SPAMD_PORT: "1783" })).toMatchObject({ SPAMD_HOST: "spamd", SPAMD_PORT: 1783 });
    expect(() => parse({ SPAMD_HOST: " " })).toThrow();
    expect(() => parse({ SPAMD_PORT: "70000" })).toThrow();
  });
});
