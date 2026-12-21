/**
 * The branch a night works on. Every fix commit of one night lands here, and the crew never
 * pushes to the base branch: it opens one pull request at the end of the night and a person
 * merges it.
 */
import { safeName } from "./paths.mjs";

/** `crew/night-2026-12-21T08-50-00`: safe as a git ref, and easy to find in a pull request list. */
export function nightBranchName(stamp) {
  return `crew/night-${safeName(stamp)}`;
}

/** The branch a night already saved, or the name for the night that is starting now. */
export function branchFor(state, runId) {
  return state?.branch ?? nightBranchName(runId);
}

/** The branch the pull request goes into. The crew reads it from git, and "main" is the fallback. */
export function baseBranchFor(current, saved) {
  if (typeof saved === "string" && saved !== "") return saved;
  if (typeof current === "string" && current !== "" && current !== "HEAD") return current;
  return "main";
}
