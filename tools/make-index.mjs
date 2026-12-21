// Writes dist/external.json, the plugin index Sunbird reads when this repo is added as a plugin repository. It fetches
// releases/latest/download/external.json and downloads stream-idler.js from beside it, checking the SHA-256.
// Usage: node tools/make-index.mjs   (after npm run build)
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { FILE, manifest, NAME } from "./manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, "dist", FILE));

const index = [{
    name: NAME,
    description: manifest.description,
    warning: manifest.warning,
    sha256: createHash("sha256").update(source).digest("hex")
}];

mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(join(root, "dist", "external.json"), JSON.stringify(index, null, 2) + "\n");
console.log(`dist/external.json for v${manifest.version} (${index[0].sha256})`);
