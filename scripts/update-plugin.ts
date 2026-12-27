// Creates or updates your own BrowserIQ plugin with WIQD. Run with: npm run plugin:update
// Copilot rejects an update that reuses a version, so this first raises TEAMS_APP_VERSION
// in the untracked env file. The repository keeps the package.json version.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const project = "apps/copilot-plugin";
const env = `${project}/env/.env.local`;
const text = existsSync(env) ? readFileSync(env, "utf8") : "TEAMSFX_ENV=local\nAPP_NAME_SUFFIX=local\nAGENT_SCOPE=shared\n";
const current = /^TEAMS_APP_VERSION=(.*)$/m.exec(text)?.[1]?.trim() ?? JSON.parse(readFileSync("package.json", "utf8")).version;
if (!/^[1-9]\d*\.\d+\.\d+$/.test(current)) throw new Error(`TEAMS_APP_VERSION in ${env} must look like 1.0.0`);
const line = `TEAMS_APP_VERSION=${current.replace(/\d+$/, (patch: string) => String(Number(patch) + 1))}`;
mkdirSync(`${project}/env`, { recursive: true });
writeFileSync(env, /^TEAMS_APP_VERSION=/m.test(text) ? text.replace(/^TEAMS_APP_VERSION=.*$/m, line) : `${text.trimEnd()}\n${line}\n`);
console.log(line);

// Extra arguments, such as --verbose, are passed to both WIQD commands.
const extra = process.argv.slice(2).join(" ");
for (const step of ["validate --mode source", "provision"]) {
  const run = spawnSync(`wiqd plugin ${step} --env local --path ${project} ${extra}`, { shell: true, stdio: "inherit" });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
