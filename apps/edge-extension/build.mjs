import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await build({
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
});
for (const file of ["manifest.json", "style.css", "offscreen.html"]) {
  await copyFile(`src/${file}`, `dist/${file}`);
}
await cp("src/icons", "dist/icons", { recursive: true });
// Ship the Copilot skill so the settings page can offer it as a download.
await mkdir("dist/skill");
await copyFile("../copilot-plugin/appPackage/skills/browseriq-favorites/SKILL.md", "dist/skill/SKILL.md");
// The CSP blocks <img> and inline styles, so the logo is inlined as markup at build time.
const logo = (await readFile("../../assets/logo.svg", "utf8")).trim();
for (const file of ["popup.html", "settings.html"]) {
  const html = await readFile(`src/${file}`, "utf8");
  if (!html.includes("<!--logo-->")) throw new Error(`${file} has no <!--logo--> slot`);
  await writeFile(`dist/${file}`, html.replace("<!--logo-->", () => logo));
}
