// Puts Sunbird's `phoenix.d.ts` (the typings of the plugin API) into .cache/, which tsconfig.json includes, so that
// `npm run typecheck` checks src/ against the real API. The file belongs to Sunbird (EUPL-1.2), so it is downloaded here
// instead of being copied into this repo.
//
//   node tools/fetch-types.mjs            download it unless .cache/phoenix.d.ts is already there
//   node tools/fetch-types.mjs --force    download it again
//   PHOENIX_DTS=<file or https URL>       use that file instead (a local Sunbird checkout, say)
//   PHOENIX_DTS_REF=<commit, tag or branch>  another Sunbird revision than the pinned one
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// The Sunbird revision src/ was last checked against.
const PINNED_REF = "f5d3c13b336d0e002cf5079dc3b22d51c22dd738";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, ".cache", "phoenix.d.ts");
const force = process.argv.includes("--force");
const ref = process.env.PHOENIX_DTS_REF || PINNED_REF;
const source = process.env.PHOENIX_DTS || `https://raw.githubusercontent.com/sunbird-tools/sunbird/${ref}/crates/runtime/phoenix.d.ts`;

if (existsSync(target) && !force && !process.env.PHOENIX_DTS && !process.env.PHOENIX_DTS_REF) {
    console.log(`${target} is already there (use --force to download it again)`);
    process.exit(0);
}

let text;
try {
    if (/^https:\/\//.test(source)) {
        const res = await fetch(source);
        if (!res.ok) throw new Error(`${source} answered ${res.status}`);
        text = await res.text();
    } else {
        text = readFileSync(source, "utf8");
    }
} catch (e) {
    console.error(`couldn't get phoenix.d.ts from ${source}: ${e.message}`);
    console.error("Set PHOENIX_DTS to a local copy (crates/runtime/phoenix.d.ts in a Sunbird checkout) and run it again.");
    process.exit(1);
}

if (!/declare\s+(namespace\s+Phoenix|const\s+phoenix)/.test(text)) {
    console.error(`${source} doesn't look like phoenix.d.ts (no "declare namespace Phoenix" or "declare const phoenix")`);
    process.exit(1);
}

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, text);
console.log(`phoenix.d.ts (${text.length} bytes) from ${/^https:\/\//.test(source) ? `${source}` : source}`);
