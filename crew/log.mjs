/**
 * One timestamped line per event, on the console and in the run's log file.
 * Plain text only: no escape codes, so the file reads the same in an editor, in `less`
 * and in the morning report.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const two = (value) => String(value).padStart(2, "0");

/** `19:42:07` in the machine's local time. */
export function clockTime(date = new Date()) {
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

/**
 * @param {{filePath?: string, quiet?: boolean, now?: () => Date}} options
 */
export function createLog(options = {}) {
  const { filePath, quiet = false, now = () => new Date() } = options;
  if (filePath) mkdirSync(dirname(filePath), { recursive: true });
  const write = (line) => {
    if (filePath) appendFileSync(filePath, `${line}\n`);
    if (!quiet) process.stdout.write(`${line}\n`);
  };
  return {
    filePath,
    /** `06:16:34  scan      sample-app: 3 open issues` */
    line(tag, message) {
      write(`${clockTime(now())}  ${String(tag).padEnd(9)} ${message}`);
    },
    /** A line with no tag, for the banner and the morning report. */
    plain(message) {
      write(message);
    },
    blank() {
      write("");
    }
  };
}

/** A log that writes nowhere: for tests and for `--quiet` runs with no file. */
export function silentLog() {
  return { filePath: undefined, line() {}, plain() {}, blank() {} };
}
