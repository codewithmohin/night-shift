#!/usr/bin/env node
/**
 * The escape hatch.
 *
 *   node scripts/reset.mjs                print the commands that undo the crew's work
 *   node scripts/reset.mjs --yes          run them: restore sample-app to the last commit
 *   node scripts/reset.mjs --drop --yes   delete sample-app and commit, so the gate goes green now
 */
import { runCommand } from "../crew/exec.mjs";

const args = process.argv.slice(2);
const confirmed = args.includes("--yes");
const drop = args.includes("--drop");
const restore = [
  ["git", "checkout", "--", "sample-app"],
  ["git", "clean", "-fd", "sample-app"]
];
const remove = [
  ["git", "rm", "-r", "--quiet", "sample-app"],
  ["git", "commit", "-m", "chore: remove the sample app the crew was working on"]
];
const plan = drop ? remove : restore;

process.stdout.write("Night Shift reset. These are the commands:\n");
for (const [command, ...rest] of plan) process.stdout.write(`  ${command} ${rest.join(" ")}\n`);
if (!confirmed) {
  process.stdout.write("Nothing was run. Add --yes to run them.\n");
  process.exit(0);
}
for (const [command, ...rest] of plan) {
  const run = await runCommand({ command, args: rest, cwd: process.cwd(), timeoutMs: 120_000 });
  process.stdout.write(`${run.code === 0 ? "ok  " : "fail"} ${command} ${rest.join(" ")}\n${run.stdout}${run.stderr}`);
}
process.stdout.write(drop ? "sample-app is gone: push, and the gate has nothing left to report.\n" : "sample-app is back to the last commit.\n");
