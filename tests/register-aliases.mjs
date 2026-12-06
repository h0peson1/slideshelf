import { registerHooks } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";

const projectRoot = process.cwd();
const srcRoot = path.join(projectRoot, "src");

// Shared mutable cookie jar for tests
const globalTestState = globalThis;
globalTestState.__slideshelf_test_cookies = new Map();

function resolveLocalFile(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mjs`,
    `${basePath}.js`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
    path.join(basePath, "index.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/headers") {
      return { shortCircuit: true, url: "slideshelf-mock:next/headers" };
    }
    if (specifier === "next/cache") {
      return { shortCircuit: true, url: "slideshelf-mock:next/cache" };
    }
    if (specifier === "next/server") {
      const nextServerFile = path.join(
        projectRoot,
        "node_modules",
        "next",
        "server.js",
      );
      return { shortCircuit: true, url: pathToFileURL(nextServerFile).href };
    }
    if (specifier.startsWith("@/")) {
      const target = path.join(srcRoot, specifier.slice(2));
      const resolved = resolveLocalFile(target);
      if (resolved) {
        return { shortCircuit: true, url: resolved };
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = path.resolve(parentDir, specifier);
      const resolved = resolveLocalFile(target);
      if (resolved) {
        return { shortCircuit: true, url: resolved };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "slideshelf-mock:next/headers") {
      return {
        shortCircuit: true,
        format: "module",
        source: `
          export async function cookies() {
            const jar = globalThis.__slideshelf_test_cookies;
            return {
              get(name) {
                const value = jar.get(name);
                return value === undefined ? undefined : { name, value };
              },
              set(name, value) {
                jar.set(name, value);
              },
              delete(name) {
                jar.delete(name);
              },
            };
          }
        `,
      };
    }
    if (url === "slideshelf-mock:next/cache") {
      return {
        shortCircuit: true,
        format: "module",
        source: `export function revalidatePath() {}`,
      };
    }
    return nextLoad(url, context);
  },
});
