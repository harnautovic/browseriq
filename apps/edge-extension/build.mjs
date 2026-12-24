import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

await mkdir("dist", { recursive: true });
await build({
  entryPoints: ["src/popup.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  outfile: "dist/popup.js",
});
for (const file of ["manifest.json", "popup.html", "popup.css"]) {
  await copyFile(`src/${file}`, `dist/${file}`);
}
