// oxlint-disable effecttsgo/node-builtin-import -- Build config, run by Vite outside any Effect runtime.
import { DEV_PROXIED_PATH_PREFIXES } from "@t3tools/shared/devProxy";
import tailwindcss from "@tailwindcss/vite";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import pdfjs from "pdfjs-dist/package.json" with { type: "json" };
import "vite-plus/test/config";
import { playwright } from "vite-plus/test/browser-playwright";
import { defineConfig, type Plugin } from "vite-plus";
import solidPlugin from "@solidjs/vite-plugin";

import { thirdPartyLicensesPlugin } from "../../scripts/lib/third-party-licenses";
import { serviceWorker as worker, type WorkerBuild } from "./src/sw";

const backend = `http://localhost:${process.env.T3CODE_PORT ?? 13773}/`;

// Its "browser" build decodes through `document`, which node tests lack. It is a dependency
// of remark-parse's parser, reached through @t3tools/shared, so it resolves along that chain.
const nodeEntityDecoder = ["remark-parse", "mdast-util-from-markdown"]
  .reduce(
    (require, next) => NodeModule.createRequire(require.resolve(next)),
    NodeModule.createRequire(
      NodePath.resolve(import.meta.dirname, "../../packages/shared/package.json"),
    ),
  )
  .resolve("decode-named-character-reference");

/**
 * A cache for this run alone. Vite doesn't rescan a kept one when an import is added, so it reloads
 * mid-test and fails; with `optimizeDeps.force`, a run deletes the cache another is using.
 */
function browserTestCache(): string {
  const dir = NodePath.resolve(
    import.meta.dirname,
    `node_modules/.vite/browser-test-${process.pid}-${Date.now()}`,
  );
  process.once("exit", () => NodeFS.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

/**
 * Vite emits every `new URL("x.wasm", import.meta.url)` it sees before tree-shaking, so Office
 * engines nothing calls would ship too. A hashed name can only be loaded by output that spells it;
 * unhashed ones (pdf.js's decoders) are looked up by name.
 */
function dropUnreferencedAssets(): Plugin {
  return {
    name: "treflex-drop-unreferenced-assets",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const files = Object.values(bundle);
      const candidates = files
        .filter(
          (file) =>
            file.type === "asset" &&
            /\.(?:wasm|m?js)$/.test(file.fileName) &&
            !file.names.some((name) => file.fileName.endsWith(`/${name}`)),
        )
        .map(({ fileName }) => ({
          fileName,
          name: fileName.slice(fileName.lastIndexOf("/") + 1),
          referencedBy: new Set<string>(),
        }));

      // A suffix lookup checks each extension occurrence without rescanning the bundle per asset.
      const suffixLength = candidates.reduce(
        (length, { name }) => Math.min(length, name.length),
        12,
      );
      const candidatesBySuffix = new Map<string, typeof candidates>();
      for (const candidate of candidates) {
        const suffix = candidate.name.slice(-suffixLength);
        const matches = candidatesBySuffix.get(suffix);
        if (matches) matches.push(candidate);
        else candidatesBySuffix.set(suffix, [candidate]);
      }
      const decoder = new TextDecoder();
      for (const file of files) {
        const content = file.type === "chunk" ? file.code : file.source;
        if (
          typeof content !== "string" &&
          !/\.(?:m?js|css|html|json|webmanifest)$/.test(file.fileName)
        )
          continue;
        const source = typeof content === "string" ? content : decoder.decode(content);
        for (const match of source.matchAll(/\.(?:wasm|m?js)/g)) {
          const end = match.index + match[0].length;
          for (const candidate of candidatesBySuffix.get(
            source.substring(end - suffixLength, end),
          ) ?? []) {
            if (candidate.fileName !== file.fileName && source.endsWith(candidate.name, end))
              candidate.referencedBy.add(file.fileName);
          }
        }
      }

      const dropped: string[] = [];
      let removed = true;
      while (removed) {
        removed = false;
        for (const { fileName, referencedBy } of candidates) {
          if (!(fileName in bundle) || [...referencedBy].some((by) => by in bundle)) continue;
          delete bundle[fileName];
          delete bundle[`${fileName}.map`];
          dropped.push(fileName);
          removed = true;
        }
      }
      if (!dropped.some((fileName) => fileName.endsWith(".wasm")))
        this.error("found no unused Office engine to drop");
      this.info(`dropped ${dropped.length} files nothing loads: ${dropped.join(", ")}`);
    },
  };
}

// @betteroffice/fonts-cjk lists each CJK face twice: whole (`<Face>.otf.zst`) and as progressive
// slices (`<Face>/...`), 27 MB each. Stock's Office previews fetch only the whole ones.
const CJK_SLICE_ENTRY = /^[ \t]*"[^"\n/]+\/[^"\n]*": \(\) => new URL\([^\n]*\),?[ \t]*$/gm;
function wholeCjkFontsOnly(): Plugin {
  return {
    name: "treflex-whole-cjk-fonts-only",
    transform(code, id) {
      if (!/[/\\]@betteroffice[/\\]fonts-cjk[/\\]dist[/\\]index\.js$/.test(id)) return;
      const stripped = code.replace(CJK_SLICE_ENTRY, "");
      if (stripped === code) this.error("found no CJK font slice entries to drop");
      return { code: stripped, map: null };
    },
  };
}

/**
 * Vitest routes every dynamic import through a global it sets in a worker's own body, which runs
 * after the worker's imports. The PowerPoint engine imports dynamically as it loads, so the global
 * has to come from an import ahead of it.
 */
function earlyWorkerImports(): Plugin {
  const runner = "globalThis.__vitest_browser_runner__={wrapDynamicImport:(load)=>load()}";
  return {
    name: "treflex-early-worker-imports",
    enforce: "pre",
    transform(code, id) {
      if (!/[?&]worker_file&type=module/.test(id)) return;
      return {
        code: `import "data:text/javascript,${encodeURIComponent(runner)}";${code}`,
        map: null,
      };
    },
  };
}

/**
 * Fails on a `~/` import that `resolve.alias` doesn't name. Vite would otherwise resolve one in a
 * stock file by apps/web's own tsconfig.json, and bring React in unnoticed.
 */
function refuseStockAlias(): Plugin {
  return {
    name: "treflex-refuse-stock-alias",
    enforce: "pre",
    resolveId: {
      filter: { id: /^~\// },
      handler(source, importer) {
        this.error(`${importer ?? "A file"} imports ${source}, which this client has no file for.`);
      },
    },
  };
}

/**
 * Gives stock's files this client's gt-i18n for gt-react, whose `msg` it has without React. An
 * alias would look for it from apps/web, which doesn't list it.
 */
function translateWithoutReact(): Plugin {
  const here = NodePath.resolve(import.meta.dirname, "src/i18n.ts");
  return {
    name: "treflex-translate-without-react",
    enforce: "pre",
    resolveId: {
      filter: { id: /^gt-react$/ },
      handler() {
        return this.resolve("gt-i18n", here);
      },
    },
  };
}

/** Writes dist/sw.js from src/sw.ts, with the build's file list and the shell to precache. */
function serviceWorker(): Plugin {
  return {
    name: "treflex-service-worker",
    apply: "build",
    writeBundle({ dir }) {
      if (dir === undefined) return;
      const read = (path: string) => NodeFS.readFileSync(NodePath.join(dir, path), "utf8");
      const all = NodeFS.readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => NodePath.relative(dir, NodePath.join(entry.parentPath, entry.name)))
        .map((path) => `/${path.replaceAll("\\", "/")}`)
        .filter((path) => path !== "/sw.js")
        .toSorted();
      const hashed = all.filter((path) => path.startsWith("/assets/"));
      const linked = [...read("index.html").matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(
        (match) => match[1]!,
      );
      const fonts = linked
        .filter((path) => path.endsWith(".css"))
        .flatMap((path) => [...read(path).matchAll(/url\((\/assets\/[^)]+)\)/g)])
        .map((match) => match[1]!);
      const shell = ["/", ...new Set([...linked, ...fonts].filter((path) => all.includes(path)))];
      const hash = NodeCrypto.createHash("sha256").update(hashed.join("\n"));
      // Unhashed files, index.html among them, change without changing a name.
      for (const path of all) {
        if (!path.startsWith("/assets/"))
          hash.update(NodeFS.readFileSync(NodePath.join(dir, path)));
      }
      const build: WorkerBuild = {
        id: hash.digest("hex").slice(0, 12),
        shell,
        files: [...new Set([...hashed, ...shell])],
        bypass: DEV_PROXIED_PATH_PREFIXES,
      };
      NodeFS.writeFileSync(
        NodePath.join(dir, "sw.js"),
        `(${worker.toString()})(${JSON.stringify(build)});\n`,
      );
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    refuseStockAlias(),
    translateWithoutReact(),
    solidPlugin(),
    tailwindcss(),
    thirdPartyLicensesPlugin({
      bundleName: "web",
      configFile: new URL("../../third-party-licenses.config.json", import.meta.url),
      packageManifests: [
        { bundle: "web", path: new URL("./package.json", import.meta.url) },
        // The workers in stockFiles.ts bundle packages only this one names.
        { bundle: "web", path: new URL("../web/package.json", import.meta.url) },
        { bundle: "server", path: new URL("../server/package.json", import.meta.url) },
      ],
    }),
    wholeCjkFontsOnly(),
    dropUnreferencedAssets(),
    serviceWorker(),
  ],
  // Pre-bundling would give the app a second copy of treflex's contexts.
  optimizeDeps: { exclude: ["treflex", "treflex-solid"] },
  build: {
    target: "esnext",
    rolldownOptions: {
      output: {
        // pdf.js finds its decoders by name, relative to `wasmUrl`.
        assetFileNames: (asset) =>
          asset.originalFileNames.some((path) => /[/\\]pdfjs-dist[/\\]wasm[/\\]/.test(path))
            ? `assets/pdfjs-${pdfjs.version}/[name][extname]`
            : "assets/[name]-[hash][extname]",
      },
    },
  },
  // Pierre's diff worker splits its highlighter into chunks, which a classic worker can't load.
  worker: { format: "es", plugins: () => [refuseStockAlias(), wholeCjkFontsOnly()] },
  // Without "browser", Node resolves solid-js and @solidjs/web to their server builds.
  resolve: {
    conditions: ["browser"],
    // What stock's tablePng.ts imports. The same three are in tsconfig.json's `paths`.
    alias: [
      {
        find: /^~\/lib\/imageCanvas$/,
        replacement: NodePath.resolve(import.meta.dirname, "../web/src/lib/imageCanvas.ts"),
      },
      {
        find: /^~\/lib\/imageCompression$/,
        replacement: NodePath.resolve(import.meta.dirname, "src/encodeCanvas.ts"),
      },
      { find: /^~\/textDirection$/, replacement: "@t3tools/shared/textDirection" },
    ],
  },
  ssr: { resolve: { conditions: ["browser"] } },
  test: {
    environment: "node",
    server: {
      deps: { inline: ["treflex", "treflex-solid", /remark|mdast|micromark|parse-entities/] },
    },
    alias: { "decode-named-character-reference": nodeEntityDecoder },
    ...(mode === "bench"
      ? {
          include: ["bench/**/*.bench.ts"],
          // Not a `define`: treflex reads `import.meta.env?.DEV`, which one doesn't match.
          env: { DEV: "" },
          testTimeout: 0,
          disableConsoleIntercept: true,
        }
      : {
          setupFiles: ["treflex/vitest", "./src/i18n.ts"],
          projects: [
            { extends: true, test: { name: "node", include: ["src/**/*.test.ts"] } },
            {
              extends: true,
              test: {
                name: "dom",
                include: ["src/**/*.test.tsx"],
                exclude: ["src/**/*.browser.test.tsx"],
                environment: "jsdom",
              },
            },
            {
              extends: true,
              plugins: [earlyWorkerImports()],
              // Vitest's browser server inherits `server`, so two test runs would want one port.
              server: { strictPort: false },
              cacheDir: browserTestCache(),
              // A package the scan misses, in a worker or this one, reloads the tests that are running.
              optimizeDeps: {
                include: ["heic-to/csp"],
                entries: [
                  "../web/src/components/files/binaryPreview.worker.ts",
                  "../web/src/components/files/officePreview.worker.ts",
                  "../web/src/components/files/office/*.worker.ts",
                ],
              },
              test: {
                name: "browser",
                include: ["src/**/*.browser.test.tsx"],
                browser: {
                  enabled: true,
                  headless: true,
                  provider: playwright(),
                  instances: [{ browser: "chromium" }],
                  screenshotFailures: false,
                },
              },
            },
          ],
        }),
  },
  server: {
    host: "localhost",
    port: Number(process.env.TREFLEX_WEB_PORT ?? 5734),
    strictPort: true,
    // Reached from other devices through Tailscale Serve, which keeps the tailnet hostname.
    allowedHosts: [".ts.net"],
    proxy: Object.fromEntries(
      DEV_PROXIED_PATH_PREFIXES.map((prefix) => [
        prefix,
        {
          target: backend,
          changeOrigin: false,
          ...(prefix === "/ws" || prefix === "/api" ? { ws: true } : {}),
        },
      ]),
    ),
  },
}));
