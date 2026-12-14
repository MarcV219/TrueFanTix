import { execFileSync } from "node:child_process";
import { join } from "node:path";

const script = join(process.cwd(), "scripts/isolated-staging-smoke-preflight.mjs");
const commit = "a".repeat(40);
const env = {
  EXPECTED_GIT_COMMIT: commit,
  VERCEL_GIT_COMMIT_SHA: commit,
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "staging",
  PRIMARY_STAGING_SMOKE_ACCESS_MODE: "approved-deployment-protection-read-only",
};

function run(overrides: Record<string, string | undefined> = {}) {
  return execFileSync("node", [script], {
    encoding: "utf8",
    env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", ...env, ...overrides },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

describe("commit-bound isolated staging smoke preflight", () => {
  it("accepts only a staging preview whose deployed build matches the expected commit", () => {
    expect(run()).toContain("Commit-bound isolated staging smoke preflight passed");
  });

  it.each([
    ["different deployed commit", { VERCEL_GIT_COMMIT_SHA: "b".repeat(40) }, "deployed commit does not match"],
    ["non-staging ref", { VERCEL_GIT_COMMIT_REF: "feature" }, "VERCEL_ENV=preview and VERCEL_GIT_COMMIT_REF=staging are required"],
    ["unapproved access mode", { PRIMARY_STAGING_SMOKE_ACCESS_MODE: "none" }, "approved read-only Deployment Protection access method is required"],
    ["access-gate bypass", { PRIMARY_STAGING_SMOKE_BYPASS: "true" }, "access-gate bypass configuration is prohibited"],
  ])("refuses %s", (_name, overrides, message) => {
    expect(() => run(overrides)).toThrow(message);
  });
});
