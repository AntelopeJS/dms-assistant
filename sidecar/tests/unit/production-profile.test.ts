import { afterEach, describe, expect, it, vi } from "vitest";
import { parseArgs } from "../../src/index.js";
import { parseProductionProfile } from "../../src/state/production-profile.js";

afterEach(() => vi.restoreAllMocks());

describe("parseProductionProfile", () => {
  it("keeps every value the backend sent", () => {
    const profile = parseProductionProfile(
      JSON.stringify({
        subscription: "server",
        provider: "codex",
        model: "gpt-5.5",
        thinking: "high",
        requestTimeoutMinutes: 30,
        notifyRequests: false,
      }),
    );
    expect(profile).toEqual({
      subscription: "server",
      provider: "codex",
      model: "gpt-5.5",
      thinking: "high",
      requestTimeoutMinutes: 30,
      notifyRequests: false,
    });
  });

  it("falls back to claude with a warning for a provider it does not know", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const profile = parseProductionProfile(
      JSON.stringify({ subscription: "server", provider: "mistral" }),
    );
    expect(profile.provider).toBe("claude");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("mistral"));
  });

  it("keeps the other fields when only one is wrong, not the all-default profile", () => {
    const profile = parseProductionProfile(
      JSON.stringify({
        subscription: "server",
        provider: "codex",
        thinking: "extreme",
        requestTimeoutMinutes: 15,
      }),
    );
    expect(profile).toMatchObject({
      subscription: "server",
      provider: "codex",
      thinking: "medium",
      requestTimeoutMinutes: 15,
    });
  });

  it("reads a value that is no JSON as the member subscription, never the machine's", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseProductionProfile("{not json").subscription).toBe("member");
    expect(parseProductionProfile("null").subscription).toBe("member");
    expect(parseProductionProfile("{}").subscription).toBe("member");
  });

  it("fills the contract defaults for a field it was not sent", () => {
    expect(parseProductionProfile("{}")).toEqual({
      subscription: "member",
      provider: "claude",
      model: "claude-opus-5-5",
      thinking: "medium",
      requestTimeoutMinutes: 5,
      notifyRequests: true,
    });
  });
});

describe("--production-profile", () => {
  it("is absent without the flag, which is development", () => {
    expect(parseArgs([]).productionProfile).toBeUndefined();
  });

  it("carries the parsed profile on the arguments", () => {
    const args = parseArgs([
      "--production-profile",
      JSON.stringify({ subscription: "server", provider: "codex" }),
    ]);
    expect(args.productionProfile).toMatchObject({
      subscription: "server",
      provider: "codex",
    });
  });
});
