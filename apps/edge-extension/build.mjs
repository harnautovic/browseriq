import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

await mkdir("dist", { recursive: true });
await build({
  entryPoints: {
    popup: "src/popup.ts",
    background: "src/sync-worker.ts",
    offscreen: "src/offscreen.ts",
    sync: "src/sync.ts",
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  outdir: "dist",
});
for (const file of ["manifest.json", "popup.html", "popup.css", "offscreen.html", "sync.html"]) {
  await copyFile(`src/${file}`, `dist/${file}`);
}
