const COMMIT_SHA = /^[0-9a-f]{40}$/i;
const APPROVED_READ_ONLY_ACCESS = "approved-deployment-protection-read-only";

function requiredCommit(value, name) {
  const commit = value?.trim() ?? "";
  if (!COMMIT_SHA.test(commit)) throw new Error(`Isolated staging smoke refused: ${name} must be a 40-character commit SHA.`);
  return commit.toLowerCase();
}

export function validateCommitBoundIsolatedStagingSmoke(env) {
  const expectedCommit = requiredCommit(env.EXPECTED_GIT_COMMIT, "EXPECTED_GIT_COMMIT");
  const deployedCommit = requiredCommit(env.VERCEL_GIT_COMMIT_SHA, "VERCEL_GIT_COMMIT_SHA");
  if (env.VERCEL_ENV !== "preview" || env.VERCEL_GIT_COMMIT_REF !== "staging") {
    throw new Error("Isolated staging smoke refused: VERCEL_ENV=preview and VERCEL_GIT_COMMIT_REF=staging are required.");
  }
  if (deployedCommit !== expectedCommit) {
    throw new Error("Isolated staging smoke refused: deployed commit does not match EXPECTED_GIT_COMMIT.");
  }
  if (env.PRIMARY_STAGING_SMOKE_ACCESS_MODE !== APPROVED_READ_ONLY_ACCESS) {
    throw new Error("Isolated staging smoke refused: an approved read-only Deployment Protection access method is required.");
  }
  if (env.PRIMARY_STAGING_SMOKE_BYPASS?.trim()) {
    throw new Error("Isolated staging smoke refused: access-gate bypass configuration is prohibited.");
  }
  return { expectedCommit, deployedCommit, ref: env.VERCEL_GIT_COMMIT_REF };
}

if (process.argv[1]?.endsWith("/isolated-staging-smoke-preflight.mjs")) {
  validateCommitBoundIsolatedStagingSmoke(process.env);
  console.log("Commit-bound isolated staging smoke preflight passed; no network call, deployment, credential read, or access-gate bypass was performed.");
}
