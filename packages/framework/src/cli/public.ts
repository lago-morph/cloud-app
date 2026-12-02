/**
 * CLI entry used by the package binary (bin/prototype-framework.js): CLI-REQ-001 commands,
 * honest exit statuses (CLI-REQ-003), no secret output (CLI-REQ-004). The working directory
 * is the app directory. A declared HTTPS proxy is installed before any command runs (DEC-0902).
 *
 * DEC-0974 (after WP-17's evaluation B-1, B-2; amends the start-up of DEC-0902/DEC-0903):
 * - the process's secret values (secret-named variables, a proxy URL's userinfo) are registered
 *   for redaction before anything is printed;
 * - a declared proxy that cannot be installed (not a URL) stops the command with exit 1 and a
 *   message naming the variable, never its value, instead of Node's uncaught error, which printed
 *   the whole URL; under `--json` it still prints one object (reason `proxy-invalid`);
 * - under `--json`, SIGINT and SIGTERM print the interrupted outcome before the process exits 130.
 */
import type { CliIo } from "./io.js";
import { EXIT_INTERRUPTED, runCommand } from "./main.js";
import { installDeclaredProxy } from "./proxy.js";
import { registerSecretValue, secretValuesOf } from "./redact.js";

type Environment = Readonly<Record<string, string | undefined>>;

/** The message for a declared proxy that cannot be used; it never contains the variable's value. */
export const INVALID_PROXY_MESSAGE = "the declared HTTPS proxy (HTTPS_PROXY or https_proxy) is not a valid URL, so no request can go through it; correct it (http://host:port) or unset it";

function processIo(): CliIo {
  return {
    cwd: process.cwd(),
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
    stdin: process.stdin,
  };
}

/** Runs one CLI command and resolves to the process exit status (CLI-REQ-003). */
export async function main(argv: readonly string[], deps: { readonly env?: Environment; readonly io?: CliIo } = {}): Promise<number> {
  const env = deps.env ?? process.env;
  for (const value of secretValuesOf(env)) registerSecretValue(value);
  let startupFailure: string | undefined;
  try {
    installDeclaredProxy(env);
  } catch {
    startupFailure = INVALID_PROXY_MESSAGE;
  }
  return runCommand(argv, deps.io ?? processIo(), undefined, {
    ...(startupFailure === undefined ? {} : { startupFailure }),
    onInterrupt: (handler) => {
      for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.once(signal, () => {
          handler(signal);
          process.exit(EXIT_INTERRUPTED);
        });
      }
    },
  });
}
