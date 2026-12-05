// Render the gallery to static HTML + compiled Tailwind CSS, then screenshot it.
// usage: node render.mjs <node_modules dir> [browser exe]
// Writes preview.html, preview.css, primitives.png next to this file.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const nm = path.resolve(process.argv[2]);
const browser = process.argv[3];
const { build } = await import(pathToFileURL(path.join(nm, "esbuild/lib/main.js")).href);
const tmp = path.join(path.dirname(nm), ".gallery-build");
fs.mkdirSync(tmp, { recursive: true });

// 1. bundle the gallery for node and render it to markup
const galleryPath = JSON.stringify(path.join(here, "Gallery.tsx").split(path.sep).join("/"));
fs.writeFileSync(path.join(tmp, "entry.tsx"),
  `import { renderToStaticMarkup } from "react-dom/server";\nimport Gallery from ${galleryPath};\nexport const html = renderToStaticMarkup(<Gallery />);\n`);
await build({
  entryPoints: [path.join(tmp, "entry.tsx")], bundle: true, platform: "node", format: "esm",
  outfile: path.join(tmp, "entry.mjs"), jsx: "automatic", nodePaths: [nm], logLevel: "warning",
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
});
const { html } = await import(pathToFileURL(path.join(tmp, "entry.mjs")).href + "?t=" + Date.now());

// 2. Inter (SIL OFL) next to the preview
const font = path.join(nm, "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
fs.copyFileSync(font, path.join(here, "inter.woff2"));

fs.writeFileSync(path.join(here, "preview.html"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Design system gallery</title><link rel="stylesheet" href="preview.css"></head>
<body>${html}</body></html>`);

// 3. compile Tailwind against the tokens, scanning the preview + primitives
const css = path.join(tmp, "input.css");
const rel = (p) => path.relative(tmp, p).split(path.sep).join("/");
fs.writeFileSync(css, `@import "tailwindcss";
@import "${rel(path.join(here, "..", "tokens.css"))}";
@import "${rel(path.join(here, "..", "tailwind-theme.css"))}";
@source "${rel(path.join(here, "preview.html"))}";
@source "${rel(path.join(here, "..", "primitives"))}";
@font-face { font-family: "Inter"; font-weight: 100 900; font-display: swap; src: url("inter.woff2") format("woff2"); }
body { -webkit-font-smoothing: antialiased; }
`);
execFileSync(process.execPath, [path.join(nm, "@tailwindcss/cli/dist/index.mjs"), "-i", css, "-o", path.join(here, "preview.css")], { cwd: tmp, stdio: "inherit" });

// 4. screenshot
if (browser) {
  execFileSync(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--window-size=1440,6100",
    `--screenshot=${path.join(here, "primitives.png")}`, pathToFileURL(path.join(here, "preview.html")).href], { stdio: "inherit" });
}
console.log("done:", path.join(here, "preview.html"));
