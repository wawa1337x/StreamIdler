// The `// @` lines that open the plugin bundle. Sunbird reads them without running the plugin: tools/build.mjs writes
// them, and tools/make-index.mjs copies the same description and warning into the plugin index.
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

export const NAME = "stream-idler";
export const FILE = `${NAME}.js`;

// This port's repository, from package.json ("repository"). The free notice shows it, so it is built into the bundle.
const repository = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url ?? "";
export const repoUrl = repository.replace(/^git\+/, "").replace(/\.git$/, "");

export const manifest = {
    description: "Streaming badge helper: watches your Go Live to your own second account (or, in Friends mode, to anyone), counts what is reported and checks tracking. Optional Add Streaming Time (made-up report lengths).",
    version: pkg.version,
    author: "port of cordmuffin's StreamIdler (LostMorality and contributors), adapted for Sunbird",
    permissions: ["discord", "gateway"],
    warning: "Unofficial. Streaming-badge tools can get your Discord account warned or banned. The optional Add Streaming Time sends made-up report lengths."
};

export const banner = () => [
    `// @description ${manifest.description}`,
    `// @version ${manifest.version}`,
    `// @author ${manifest.author}`,
    `// @permissions ${manifest.permissions.join(" ")}`,
    "// @enabled false",
    `// @warning ${manifest.warning}`,
    "//",
    "// StreamIdler for Sunbird. GPL-3.0-or-later. Not affiliated with Discord, Sunbird or Equicord.",
    ""
].join("\n");
