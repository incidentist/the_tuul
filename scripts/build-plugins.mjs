// Bundles each folder of plugins/ into one file that the app can install.
//
//   node scripts/build-plugins.mjs [output folder]
import { build } from "esbuild";
import { existsSync, readdirSync } from "fs";
import { join, resolve } from "path";

const PLUGINS = resolve(import.meta.dirname, "../plugins");
const output = resolve(process.argv[2] ?? join(PLUGINS, "dist"));

const ids = readdirSync(PLUGINS).filter((id) => existsSync(join(PLUGINS, id, "index.ts")));

await build({
  entryPoints: Object.fromEntries(ids.map((id) => [id, join(PLUGINS, id, "index.ts")])),
  outdir: output,
  bundle: true,
  format: "esm",
  target: "es2022",
  charset: "utf8",
  loader: { ".frag": "text", ".vert": "text" },
  // The sandbox provides this module.
  external: ["@/lib/effects"],
});

for (const id of ids) {
  console.log(join(output, `${id}.js`));
}
