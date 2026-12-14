import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const ISOLATED_DATABASE_NAME = /primary[-_].*(test|preview)|(test|preview).*primary[-_]/i;

function assertIsolatedStagingBoundary(env) {
  const primaryUrl = env.PRIMARY_TICKETING_DATABASE_URL?.trim() ?? "";
  const applicationUrl = env.DATABASE_URL?.trim() ?? "";
  let database;
  try {
    database = new URL(primaryUrl);
  } catch {
    throw new Error("Staging migration refused: dedicated database URL is invalid.");
  }
  if (
    env.PRIMARY_TICKETING_ENABLED?.trim().toLowerCase() !== "true"
    || env.PRIMARY_TICKETING_ENVIRONMENT_ID !== "isolated-preview"
    || env.PRIMARY_TICKETING_DEPLOYMENT_ID !== "isolated-preview"
    || env.PRIMARY_STAGING_CONSOLE_ENABLED?.trim().toLowerCase() !== "true"
    || !primaryUrl
    || primaryUrl !== applicationUrl
    || !["postgres:", "postgresql:"].includes(database.protocol)
    || !ISOLATED_DATABASE_NAME.test(decodeURIComponent(database.pathname.replace(/^\//, "")))
  ) {
    throw new Error("Staging migration refused: isolated-preview boundary is incomplete.");
  }
}

export function shouldMigrateIsolatedStaging(env) {
  if (env.VERCEL_ENV !== "preview" || env.VERCEL_GIT_COMMIT_REF !== "staging") return false;
  assertIsolatedStagingBoundary(env);
  return true;
}

export function validateIsolatedStagingPreflight(env) {
  if (env.VERCEL_ENV !== "preview" || env.VERCEL_GIT_COMMIT_REF !== "staging") {
    throw new Error("Staging preflight refused: VERCEL_ENV=preview and VERCEL_GIT_COMMIT_REF=staging are required.");
  }
  assertIsolatedStagingBoundary(env);
  if (env.PRIMARY_STAGING_CONSOLE_ENABLED?.trim().toLowerCase() !== "true") {
    throw new Error("Staging preflight refused: PRIMARY_STAGING_CONSOLE_ENABLED=true is required.");
  }
  if ((env.PRIMARY_STAGING_CONSOLE_ACCESS_TOKEN?.trim().length ?? 0) < 32) {
    throw new Error("Staging preflight refused: PRIMARY_STAGING_CONSOLE_ACCESS_TOKEN must be at least 32 characters.");
  }
}

function run(command, args) {
  const result = spawnSync(command, args, { env: process.env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function main() {
  if (process.argv.includes("--dry-run-isolated-staging-preflight")) {
    validateIsolatedStagingPreflight(process.env);
    console.log("Isolated staging preflight passed; no migration, build, deployment, or network call was performed.");
    return;
  }
  if (shouldMigrateIsolatedStaging(process.env)) {
    console.log("Applying migrations to the verified isolated staging database.");
    run("npx", ["prisma", "migrate", "deploy"]);
  }
  run("npm", ["run", "build"]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
