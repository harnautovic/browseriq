// Renders the PNG icons from assets/*.svg. Run with: npm run icons
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { chromium } from "playwright";

const logo = await readFile("assets/logo.svg", "utf8");
const small = await readFile("assets/logo-16.svg", "utf8");
const outline = await readFile("assets/logo-outline.svg", "utf8");
const icons = [
  { svg: small, size: 16, canvas: 16, file: "apps/edge-extension/src/icons/icon-16.png" },
  ...[32, 48, 128].map(size => ({ svg: logo, size, canvas: size, file: `apps/edge-extension/src/icons/icon-${size}.png` })),
  { svg: logo, size: 160, canvas: 192, file: "apps/copilot-plugin/appPackage/color.png" },
  { svg: outline, size: 32, canvas: 32, file: "apps/copilot-plugin/appPackage/outline.png" },
];

const browser = await chromium.launch({ channel: "chromium" });
try {
  const page = await browser.newPage();
  for (const { svg, size, canvas, file } of icons) {
    await mkdir(dirname(file), { recursive: true });
    await page.setViewportSize({ width: canvas, height: canvas });
    await page.setContent(`<body style="margin:0;display:grid;place-items:center;height:${canvas}px">
      ${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body>`);
    await page.screenshot({ path: file, omitBackground: true });
    console.log(`${file} (${canvas}×${canvas})`);
  }
} finally {
  await browser.close();
}
