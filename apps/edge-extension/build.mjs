import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, posix } from "node:path";
import { build } from "esbuild";
import { zipSync } from "fflate";

process.chdir(import.meta.dirname);

// App ID of the BrowserIQ.zip that users upload in Copilot. WIQD environments get their own ID when provisioned.
const PLUGIN_ID = "d1d21cf0-22c2-4c1d-9e4c-bb4cdce5628b";
const PLUGIN = "../copilot-plugin/appPackage";

// Edge Add-ons rejects nested archives. Bundle the individual resources for offline download instead.
const { version } = JSON.parse(await readFile("../../package.json", "utf8"));
const manifest = (await readFile(`${PLUGIN}/manifest.json`, "utf8"))
  .replaceAll("${{TEAMS_APP_ID}}", PLUGIN_ID)
  .replaceAll("${{TEAMS_APP_VERSION}}", version);
if (manifest.includes("${{")) throw new Error("plugin manifest.json has an unset ${{…}} variable");
const app = JSON.parse(manifest);
if (app.agentSkills.length !== 1) throw new Error("the settings page offers exactly one skill file");
const skill = posix.join(app.agentSkills[0].folder, "SKILL.md");
const files = { "manifest.json": manifest, [skill]: await readFile(`${PLUGIN}/${skill}`, "utf8") };
for (const icon of [app.icons.color, app.icons.outline]) files[icon] = await readFile(`${PLUGIN}/${icon}`, "base64");

const { outputFiles } = await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: {
    popup: "src/popup.ts",
    background: "src/sync-worker.ts",
    offscreen: "src/offscreen.ts",
    settings: "src/settings.ts",
  },
  bundle: true,
  define: { COPILOT_FILES: JSON.stringify(files) },
  format: "esm",
  platform: "browser",
  outdir: "dist",
  write: false,
});
// Use the same explicit files for both installs, never a snapshot of a local folder.
const extension = Object.fromEntries(outputFiles.map(file => [basename(file.path), file.contents]));
for (const file of ["manifest.json", "style.css", "offscreen.html"]) {
  extension[file] = await readFile(`src/${file}`);
}
for (const icon of Object.values(JSON.parse(extension["manifest.json"]).icons)) {
  extension[icon] = await readFile(`src/${icon}`);
}
extension["LICENSE.txt"] = await readFile("../../LICENSE");
extension["fflate-LICENSE.txt"] = await readFile(new URL("LICENSE", import.meta.resolve("fflate/package.json")));
extension["idb-keyval-LICENCE.txt"] = await readFile(new URL("LICENCE", import.meta.resolve("idb-keyval/package.json")));
extension["Apache-2.0.txt"] = await readFile("../../assets/Apache-2.0.txt");
extension["copilot/SKILL.md"] = Buffer.from(files[skill]);

// The CSP blocks <img> and inline styles, so the logo is inlined as markup at build time.
const logo = (await readFile("../../assets/logo.svg", "utf8")).trim();
for (const file of ["popup.html", "settings.html"]) {
  const html = await readFile(`src/${file}`, "utf8");
  if (!html.includes("<!--logo-->")) throw new Error(`${file} has no <!--logo--> slot`);
  extension[file] = Buffer.from(html.replace("<!--logo-->", () => logo));
}

await rm("dist", { recursive: true, force: true });
for (const [name, content] of Object.entries(extension)) {
  await mkdir(posix.dirname(`dist/${name}`), { recursive: true });
  await writeFile(`dist/${name}`, content);
}
await writeFile("BrowserIQ-Edge.zip", zipSync(extension, { level: 9, mtime: new Date(2026, 0, 1) }));
