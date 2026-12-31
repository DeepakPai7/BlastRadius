import "../scripts/register-ts.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

const { parseSourceImports, isSupportedSourceFile } = await import(
  "../src/parser/sourceParser.ts"
);
const { resolveImportSpecifier } = await import(
  "../src/dependency/resolver.ts"
);
const { analyzeDependencies, formatDependencyGraph } = await import(
  "../src/engine/analyzeDependencies.ts"
);

const SAMPLE_PROJECT_DIR = path.resolve("tests/fixtures/sample-project");

describe("sourceParser", () => {
  it("supports JS/TS extensions and excludes declaration files", () => {
    assert.equal(isSupportedSourceFile("a.ts"), true);
    assert.equal(isSupportedSourceFile("a.tsx"), true);
    assert.equal(isSupportedSourceFile("a.mts"), true);
    assert.equal(isSupportedSourceFile("a.cts"), true);
    assert.equal(isSupportedSourceFile("a.js"), true);
    assert.equal(isSupportedSourceFile("a.jsx"), true);
    assert.equal(isSupportedSourceFile("a.mjs"), true);
    assert.equal(isSupportedSourceFile("a.cjs"), true);
    assert.equal(isSupportedSourceFile("types.d.ts"), false);
    assert.equal(isSupportedSourceFile("styles.css"), false);
  });

  it("extracts ES imports, type-only imports, re-exports, dynamic imports, and require()", () => {
    const code = [
      `import path from "node:path";`,
      `import type { User } from "./types/user";`,
      `import { type Session, type Role } from "./types/auth";`,
      `export { helper } from "./helper";`,
      `export type { Item } from "./item";`,
      `import fs = require("node:fs");`,
      `const mod = require("./cjs-mod");`,
      `async function load() { return import("./lazy"); }`,
      `// import { ignored } from "./commented-out";`,
      `const text = 'import { fake } from "./in-string"';`,
    ].join("\n");

    const result = parseSourceImports(code, "entry.ts");
    assert.equal(result.diagnostics.length, 0);

    const simplified = result.imports.map((imp) => ({
      specifier: imp.specifier,
      kind: imp.kind,
      isTypeOnly: imp.isTypeOnly,
    }));

    assert.deepEqual(simplified, [
      { specifier: "node:path", kind: "import", isTypeOnly: false },
      { specifier: "./types/user", kind: "import", isTypeOnly: true },
      { specifier: "./types/auth", kind: "import", isTypeOnly: true },
      { specifier: "./helper", kind: "export-from", isTypeOnly: false },
      { specifier: "./item", kind: "export-from", isTypeOnly: true },
      { specifier: "node:fs", kind: "require", isTypeOnly: false },
      { specifier: "./cjs-mod", kind: "require", isTypeOnly: false },
      { specifier: "./lazy", kind: "dynamic-import", isTypeOnly: false },
    ]);
  });

  it("captures syntax diagnostics without crashing", () => {
    const brokenCode = `import { from "./broken";\nexport const = 123;`;
    const result = parseSourceImports(brokenCode, "broken.ts");
    assert.ok(result.diagnostics.length > 0);
    assert.equal(result.diagnostics[0].stage, "parse");
  });
});

describe("resolver", () => {
  const rootDir = path.resolve("/virtual-root");
  const fromFile = path.join(rootDir, "src", "app", "entry.ts");
  const existing = new Set([
    "src/app/entry.ts",
    "src/app/util.ts",
    "src/app/widget.tsx",
    "src/lib/index.ts",
    "src/legacy/mod.cjs",
  ]);

  it("resolves extensionless, exact, .js->.ts remapped, and index barrel imports", () => {
    assert.deepEqual(
      resolveImportSpecifier(fromFile, "./util", rootDir, existing),
      { status: "internal", resolvedPath: "src/app/util.ts" },
    );
    assert.deepEqual(
      resolveImportSpecifier(fromFile, "./util.js", rootDir, existing),
      { status: "internal", resolvedPath: "src/app/util.ts" },
    );
    assert.deepEqual(
      resolveImportSpecifier(fromFile, "./widget.jsx", rootDir, existing),
      { status: "internal", resolvedPath: "src/app/widget.tsx" },
    );
    assert.deepEqual(
      resolveImportSpecifier(fromFile, "../lib", rootDir, existing),
      { status: "internal", resolvedPath: "src/lib/index.ts" },
    );
    assert.deepEqual(
      resolveImportSpecifier(fromFile, "../legacy/mod.cjs", rootDir, existing),
      { status: "internal", resolvedPath: "src/legacy/mod.cjs" },
    );
  });

  it("classifies bare specifiers as external and missing or escaping relative paths as unresolved", () => {
    assert.deepEqual(
      resolveImportSpecifier(fromFile, "react", rootDir, existing),
      { status: "external", resolvedPath: null },
    );
    assert.deepEqual(
      resolveImportSpecifier(fromFile, "./missing", rootDir, existing),
      { status: "unresolved", resolvedPath: null },
    );
    assert.deepEqual(
      resolveImportSpecifier(fromFile, "../../../../outside", rootDir, existing),
      { status: "unresolved", resolvedPath: null },
    );
  });
});

describe("analyzeDependencies", () => {
  it("analyzes the sample fixture project accurately", () => {
    const graph = analyzeDependencies(SAMPLE_PROJECT_DIR);

    assert.equal(graph.summary.totalFiles, 8);
    assert.equal(graph.summary.unresolvedEdges, 0);
    assert.equal(graph.summary.externalEdges, 1);
    assert.equal(graph.errors.length, 0);

    assert.deepEqual(graph.nodes["src/index.ts"].dependencies, [
      "src/services/index.ts",
      "src/utils/config.mjs",
      "src/utils/logger.js",
    ]);
    assert.deepEqual(graph.nodes["src/index.ts"].externalDependencies, [
      "node:path",
    ]);
    assert.deepEqual(graph.nodes["src/services/index.ts"].dependents, [
      "src/index.ts",
    ]);
    assert.deepEqual(graph.nodes["src/types/models.ts"].dependents, [
      "src/components/Badge.tsx",
      "src/services/authService.ts",
      "src/services/userService.ts",
    ]);
    assert.deepEqual(graph.summary.circularDependencies, [
      [
        "src/services/authService.ts",
        "src/services/userService.ts",
        "src/services/authService.ts",
      ],
    ]);

    const formatted = formatDependencyGraph(graph);
    assert.match(formatted, /Circular dependencies:/);
    assert.match(formatted, /src\/index\.ts/);
  });

  it("can exclude type-only imports when includeTypeOnly is false", () => {
    const graph = analyzeDependencies(SAMPLE_PROJECT_DIR, {
      includeTypeOnly: false,
    });
    assert.deepEqual(graph.nodes["src/types/models.ts"].dependents, []);
  });

  it("handles unresolved imports, syntax errors, and ignored directories in temp projects", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "blastradius-test-"));
    try {
      fs.mkdirSync(path.join(tempDir, "node_modules", "pkg"), { recursive: true });
      fs.writeFileSync(
        path.join(tempDir, "node_modules", "pkg", "index.js"),
        `export const ignored = true;`,
      );
      fs.writeFileSync(
        path.join(tempDir, "index.ts"),
        `import { ok } from "./ok.js";\nimport { missing } from "./nope";\nexport { ok };`,
      );
      fs.writeFileSync(path.join(tempDir, "ok.ts"), `export const ok = 1;`);
      fs.writeFileSync(path.join(tempDir, "broken.ts"), `import { from "./x";`);

      const graph = analyzeDependencies(tempDir);

      assert.deepEqual(graph.files, ["broken.ts", "index.ts", "ok.ts"]);
      assert.deepEqual(graph.nodes["index.ts"].dependencies, ["ok.ts"]);
      assert.deepEqual(graph.nodes["index.ts"].unresolvedImports, ["./nope"]);
      assert.equal(graph.summary.unresolvedEdges, 2);
      assert.ok(graph.errors.some((e) => e.stage === "resolve" && e.filePath === "index.ts"));
      assert.ok(graph.errors.some((e) => e.stage === "parse" && e.filePath === "broken.ts"));
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("throws clear errors for missing or non-directory root paths", () => {
    assert.throws(
      () => analyzeDependencies(path.join(os.tmpdir(), "does-not-exist-blastradius-xyz")),
      /Cannot access project directory/,
    );
    assert.throws(
      () => analyzeDependencies(path.resolve("package.json")),
      /is not a directory/,
    );
  });

  it("analyzes BlastRadius src/ itself cleanly", () => {
    const graph = analyzeDependencies("src");
    assert.ok(graph.files.includes("engine/analyzeDependencies.ts"));
    assert.ok(graph.files.includes("dependency/graphBuilder.ts"));
    assert.ok(graph.files.includes("dependency/resolver.ts"));
    assert.ok(graph.files.includes("parser/sourceParser.ts"));
    assert.deepEqual(graph.nodes["engine/analyzeDependencies.ts"].dependencies, [
      "dependency/graphBuilder.ts",
      "types/dependency.ts",
    ]);
    assert.deepEqual(graph.nodes["app/layout.tsx"].unresolvedImports, [
      "./globals.css",
    ]);
    assert.equal(graph.errors.filter((e) => e.stage !== "resolve").length, 0);
  });
});
