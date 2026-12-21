// Bundles src/index.ts into one plugin file for Sunbird (QuickJS, no DOM) and writes it to dist/ and to the repo root,
// where the "install from URL" link points. Usage: node tools/build.mjs [--check]
//   --check  builds in memory and fails when the committed root file is out of date.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { banner, FILE, repoUrl } from "./manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const check = process.argv.includes("--check");

const result = await build({
    entryPoints: [join(root, "src/index.ts")],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2022",
    platform: "neutral",
    legalComments: "none",
    // src/freeNotice.ts shows the repository named in package.json.
    define: { __REPO_URL__: JSON.stringify(repoUrl) },
    banner: { js: banner() },
    logLevel: "warning"
});

const code = result.outputFiles[0].text;
const sha = createHash("sha256").update(code).digest("hex");

if (check) {
    const committed = readFileSync(join(root, FILE), "utf8");
    if (committed !== code) {
        console.error(`${FILE} is out of date. Run npm run build and commit it.`);
        process.exit(1);
    }
    console.log(`${FILE} is up to date (${sha})`);
} else {
    mkdirSync(join(root, "dist"), { recursive: true });
    writeFileSync(join(root, "dist", FILE), code);
    copyFileSync(join(root, "dist", FILE), join(root, FILE));
    console.log(`${FILE}: ${code.length} bytes, sha256 ${sha}`);
}
