// vite.config.dev.ts
import fs from "fs";
import path from "path";
import { defineConfig, loadEnv, mergeConfig, Plugin } from "vite";
import type { Rollup } from "vite";

import commonConfig from "./vite.config.common";

interface MoveSourcemapsOptions {
  targetDir?: string;
}

// Plugin to move source maps to a flat destination directory
function moveSourcemapsPlugin(options: MoveSourcemapsOptions = {}): Plugin {
  const targetDir = options.targetDir || "sourcemaps";

  return {
    name: "move-sourcemaps",
    enforce: "post",

    writeBundle(outputOptions: Rollup.NormalizedOutputOptions, bundle: Rollup.OutputBundle) {
      // Get the full target directory path
      const fullTargetDir = path.resolve(targetDir);

      // Return early if target directory doesn't exist
      if (!fs.existsSync(fullTargetDir)) {
        console.warn(
          `Target directory ${fullTargetDir} does not exist. Skipping source map movement.`,
        );
        return;
      }

      // Clear the target directory first
      try {
        const existingFiles = fs.readdirSync(fullTargetDir);
        for (const file of existingFiles) {
          const filePath = path.join(fullTargetDir, file);
          // Check if it's a file (not a directory)
          if (fs.statSync(filePath).isFile()) {
            fs.unlinkSync(filePath);
          }
        }
      } catch (err) {
        console.error(`Failed to clear directory ${fullTargetDir}:`, err);
        return; // Return early if clearing fails
      }

      // Get the output directory
      const outDir = outputOptions.dir || "dist";

      // Check if output directory exists
      if (!fs.existsSync(outDir)) {
        console.warn(`Output directory ${outDir} does not exist. No source maps to copy.`);
        return; // Return early if output directory doesn't exist
      }

      // Move each map file
      let movedCount = 0;
      Object.keys(bundle).forEach((fileName) => {
        if (fileName.endsWith(".map")) {
          const sourcemapPath = path.join(outDir, fileName);

          // Skip if source map doesn't exist
          if (!fs.existsSync(sourcemapPath)) {
            console.warn(`Source map file ${sourcemapPath} not found, skipping.`);
            return;
          }

          // Extract just the filename without the path
          const baseFileName = path.basename(fileName);
          const targetPath = path.join(fullTargetDir, baseFileName);

          try {
            // Copy the source map to the target directory
            fs.copyFileSync(sourcemapPath, targetPath);
            movedCount++;
          } catch (err) {
            console.error(`Failed to copy source map ${fileName}:`, err);
          }
        }
      });

      if (movedCount > 0) {
        console.log(`Copied ${movedCount} source maps to ${fullTargetDir}`);
      } else {
        console.log(`No source maps were copied to ${fullTargetDir}`);
      }
    },
  };
}

/**
 * Fill the page's meta tags from APP_NAME, SOURCE_URL and DEFAULT_SEPARATION_MODEL, as the
 * server's template does.
 */
function pageMetaPlugin(env: Record<string, string>): Plugin {
  const escape = (value = "") =>
    value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return {
    name: "page-meta",
    transformIndexHtml: {
      order: "pre",
      handler: (html) =>
        html
          .replaceAll("%APP_NAME%", escape(env.APP_NAME))
          .replaceAll("%SOURCE_URL%", escape(env.SOURCE_URL))
          .replaceAll("%DEFAULT_SEPARATION_MODEL%", escape(env.DEFAULT_SEPARATION_MODEL)),
    },
  };
}

export default defineConfig(({ command, mode }) =>
  mergeConfig(commonConfig, {
    // The dev server hosts the app at the root so http://localhost:5173/
    // works directly. Builds keep the common '/bundles/' base, since
    // FastAPI serves the built assets from /static/bundles/ (see
    // api/vite_assets.py).
    base: command === "serve" ? "/" : commonConfig.base,
    // Development-specific settings
    build: {
      minify: true,
      sourcemap: true,
    },
    plugins: [
      pageMetaPlugin(loadEnv(mode, process.cwd(), "")),
      moveSourcemapsPlugin({
        targetDir: "dist/sourceMaps", // Specify your target directory here
      }),
    ],
    server: {
      host: process.env.VITE_HOST || "localhost",
      port: 5173,
      // Permit any Host header in dev so containerized clients (e.g. the
      // playwright service hitting http://vite:5173) aren't rejected with 403.
      allowedHosts: true,
      fs: {
        // Allow serving files from one level up to include node_modules
        allow: [".."],
      },
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
      proxy: (() => {
        const target = process.env.TUUL_API_PROXY || "http://localhost:8000";
        return {
          "/separate_track": target,
          "/separated_track": target,
          "/align_track": target,
          "/alignment": target,
          "/download_video": target,
          "/lyrics": target,
          "/log_error": target,
          "/health": target,
          "/static": target,
        };
      })(),
    },
  }),
);
