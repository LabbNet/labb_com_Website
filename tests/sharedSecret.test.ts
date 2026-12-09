import { describe, expect, it } from "vitest";
import { checkSecret, configuredSecret, secretError } from "@/lib/sharedSecret";

const S = "s".repeat(40);

describe("configuredSecret", () => {
  it("trims and accepts 32+ chars", () => {
    expect(configuredSecret(" " + "a".repeat(32) + " ")).toBe("a".repeat(32));
  });
  it("rejects short, empty or missing values", () => {
    expect(configuredSecret("a".repeat(31))).toBeNull();
    expect(configuredSecret("  " + "a".repeat(31) + "  ")).toBeNull();
    expect(configuredSecret("")).toBeNull();
    expect(configuredSecret(undefined)).toBeNull();
  });
});

describe("checkSecret", () => {
  it("is not_configured when the env value is missing or short", () => {
    expect(checkSecret(undefined, "x")).toBe("not_configured");
    expect(checkSecret("short", "short")).toBe("not_configured");
  });
  it("is unauthorized for a wrong, missing or empty secret", () => {
    expect(checkSecret(S, S + "x")).toBe("unauthorized");
    expect(checkSecret(S, null)).toBe("unauthorized");
    expect(checkSecret(S, "")).toBe("unauthorized");
  });
  it("is ok for the same secret, ignoring surrounding space in the env", () => {
    expect(checkSecret(S, S)).toBe("ok");
    expect(checkSecret(` ${S}\n`, S)).toBe("ok");
  });
});

describe("secretError", () => {
  it("returns 503 not_configured", async () => {
    const r = secretError("not_configured");
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "not_configured" });
  });
  it("returns 401 unauthorized", async () => {
    const r = secretError("unauthorized");
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: "unauthorized" });
  });
});
