import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";

const root = new URL("../../", import.meta.url);
const image = "localhost/browseriq:check";
const run = ["run", "--rm", "--pull=never", "--network=none"];
execFileSync("podman", ["build", "--tag", image, "."], { cwd: root, stdio: "inherit" });
execFileSync("podman", [...run, image, "node", "-e",
  "require('node:assert/strict').notEqual(process.getuid(), 0)"], { stdio: "inherit" });

// Exercise the packaged default command, not just a Node import. No cloud credentials are needed.
const startup = spawnSync("podman", [...run,
  "--env", "HOSTING_MODE=container-apps", "--env", "DEVICE_MODE=relay-preview", image,
], { encoding: "utf8", timeout: 30_000 });
if (startup.error) throw startup.error;
assert.equal(startup.status, 1, startup.stderr);
assert.match(startup.stderr, /^Error: Missing or invalid BrowserIQ settings: .*\bDEVICE_TABLE_ACCOUNT\b/m);
console.log("Server image runs as non-root and rejects incomplete hosted configuration.");
