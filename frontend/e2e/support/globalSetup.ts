import { fileURLToPath } from "node:url";
import { demoBuildProblem } from "./demoBuild";

/**
 * Stops the run when the demo build is missing or older than its sources, which would test old
 * code. A setup step rather than a check in the config, so that tools which only load the config
 * (knip, `playwright test --list`) work without a build. Building here would build twice in CI.
 */
export default function requireCurrentDemoBuild(): void {
  const problem = demoBuildProblem(fileURLToPath(new URL("../..", import.meta.url)));
  if (problem !== null) throw new Error(`${problem} Run \`npm run build:demo\` before \`npm run e2e\`.`);
}
