import { afterEach, describe, expect, it } from "vitest";
import {
  effectiveGenerationMode,
  setBuilderAvailable,
} from "../../src/builder/capability.js";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";

afterEach(() => {
  setBuilderAvailable(false);
});

describe("effective generation mode", () => {
  it("keeps a stored safe preference when the builder is present", () => {
    setBuilderAvailable(true);
    expect(effectiveGenerationMode("safe")).toBe("safe");
  });

  it("falls back to vibe when the builder is absent", () => {
    setBuilderAvailable(false);
    expect(effectiveGenerationMode("safe")).toBe("vibe");
  });

  it("leaves an explicit vibe preference alone either way", () => {
    setBuilderAvailable(true);
    expect(effectiveGenerationMode("vibe")).toBe("vibe");
    setBuilderAvailable(false);
    expect(effectiveGenerationMode("vibe")).toBe("vibe");
  });

  it("re-engages safe once the builder appears", () => {
    const stored = "safe";
    setBuilderAvailable(false);
    expect(effectiveGenerationMode(stored)).toBe("vibe");
    setBuilderAvailable(true);
    expect(effectiveGenerationMode(stored)).toBe("safe");
  });
});

describe("fresh settings", () => {
  it("start a conversation in Code mode, whether the builder is present or not (fails a default that is still the builder-only scope)", () => {
    for (const present of [true, false]) {
      setBuilderAvailable(present);
      expect(effectiveGenerationMode(DEFAULT_SETTINGS.generationMode)).toBe(
        "vibe",
      );
    }
  });
});
