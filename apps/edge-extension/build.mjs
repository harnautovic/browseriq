import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, posix } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { build } from "esbuild";

process.chdir(import.meta.dirname);

// App ID of the BrowserIQ.zip that users upload in Copilot. WIQD environments get their own ID when provisioned.
const PLUGIN_ID = "d1d21cf0-22c2-4c1d-9e4c-bb4cdce5628b";
const PLUGIN = "../copilot-plugin/appPackage";

const { outputFiles } = await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: {
    popup: "src/popup.ts",
    background: "src/sync-worker.ts",
    offscreen: "src/offscreen.ts",
    settings: "src/settings.ts",
  },
  bundle: true,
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
extension["idb-keyval-LICENCE.txt"] = await readFile(new URL("LICENCE", import.meta.resolve("idb-keyval/package.json")));
extension["Apache-2.0.txt"] = await readFile("../../assets/Apache-2.0.txt");

// Ship the Copilot plugin package, and its skill on its own, so the settings page can offer them as downloads.
const { version } = JSON.parse(await readFile("../../package.json", "utf8"));
const manifest = (await readFile(`${PLUGIN}/manifest.json`, "utf8"))
  .replaceAll("${{TEAMS_APP_ID}}", PLUGIN_ID)
  .replaceAll("${{TEAMS_APP_VERSION}}", version);
if (manifest.includes("${{")) throw new Error("plugin manifest.json has an unset ${{…}} variable");
const app = JSON.parse(manifest);
if (app.agentSkills.length !== 1) throw new Error("the settings page offers exactly one skill file");
const skill = posix.join(app.agentSkills[0].folder, "SKILL.md");
const files = { "manifest.json": manifest, [skill]: await readFile(`${PLUGIN}/${skill}`) };
for (const icon of [app.icons.color, app.icons.outline]) files[icon] = await readFile(`${PLUGIN}/${icon}`);
extension["copilot/BrowserIQ.zip"] = zip(files);
extension["copilot/SKILL.md"] = files[skill];
// The CSP blocks <img> and inline styles, so the logo is inlined as markup at build time.
const logo = (await readFile("../../assets/logo.svg", "utf8")).trim();
for (const file of ["popup.html", "settings.html"]) {
  const html = await readFile(`src/${file}`, "utf8");
  if (!html.includes("<!--logo-->")) throw new Error(`${file} has no <!--logo--> slot`);
  extension[file] = html.replace("<!--logo-->", () => logo);
}

await rm("dist", { recursive: true, force: true });
for (const [name, content] of Object.entries(extension)) {
  await mkdir(posix.dirname(`dist/${name}`), { recursive: true });
  await writeFile(`dist/${name}`, content);
}
await writeFile("BrowserIQ-Edge.zip", zip(extension));

/** Deflated ZIP with a fixed timestamp, so the same sources always give the same package. */
function zip(entries) {
  const date = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content);
    const packed = deflateRawSync(data, { level: 9 });
    const path = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    parts.push(local, path, packed);
    directory.push(central, path);
    offset += local.length + path.length + packed.length;
  }
  const size = directory.reduce((total, part) => total + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}
