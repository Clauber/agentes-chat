import { runCli } from "./upstream-commit-identity/cli";

if (import.meta.main) process.exitCode = await runCli(process.argv.slice(2));
