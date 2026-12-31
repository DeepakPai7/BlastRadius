import path from "node:path";
import type {
  RelationshipCategory,
  RelationshipClassification,
} from "../types/report";

export const RELATIONSHIP_CATEGORY_LABELS: Record<
  RelationshipCategory,
  string
> = {
  "api-types": "API / Type Declarations",
  "source-test": "Source ↔ Test",
  "source-documentation": "Source ↔ Documentation",
  "test-documentation": "Test ↔ Documentation",
  "source-source": "Source ↔ Source",
  documentation: "Documentation ↔ Documentation",
  "dependency-management": "Dependency Management",
  "ci-build-release": "CI / Build / Release",
  other: "Other / Unclassified",
};

export const RELATIONSHIP_CATEGORY_ORDER: readonly RelationshipCategory[] = [
  "api-types",
  "source-test",
  "source-documentation",
  "test-documentation",
  "source-source",
  "documentation",
  "dependency-management",
  "ci-build-release",
  "other",
] as const;

type FileRole =
  | "type-declaration"
  | "test"
  | "ci-build-release"
  | "dependency-manifest"
  | "documentation"
  | "source"
  | "other";

const DEPENDENCY_FILENAMES = new Set([
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "yarn.lock",
  ".yarnrc",
  ".yarnrc.yml",
  "bun.lock",
  "bun.lockb",
  ".npmrc",
  ".nvmrc",
  ".node-version",
  "renovate.json",
]);

const DOC_FILENAMES = new Set([
  "readme",
  "changelog",
  "pre_release_changelog",
  "pre_release_docs",
  "changes",
  "history",
  "license",
  "licence",
  "contributing",
  "code_of_conduct",
  "security",
  "migration_guide",
  "upgrading",
]);

const SOURCE_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".vue",
  ".svelte",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".html",
]);

const CI_BUILD_CONFIG_REGEX =
  /^(rollup|webpack|vite|vitest|esbuild|tsup|tsdown|babel|eslint|prettier|postcss|tailwind|next|nuxt|jest|karma|mocha|playwright|cypress|gulpfile|gruntfile|release|commitlint|lint-staged|tsconfig|jsconfig)(\..+)?\.(js|cjs|mjs|ts|cts|mts|json|yml|yaml)$/i;

const CI_BUILD_EXACT_NAMES = new Set([
  "makefile",
  "dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  ".releaserc",
  ".releaserc.json",
  ".releaserc.yml",
  ".releaserc.yaml",
  ".eslintrc",
  ".eslintrc.json",
  ".eslintrc.js",
  ".eslintrc.cjs",
  ".prettierrc",
  ".prettierrc.json",
  ".babelrc",
  ".gitignore",
  ".gitattributes",
  ".editorconfig",
  ".npmignore",
]);

const TEST_DIR_SEGMENTS = new Set(["test", "tests", "__tests__", "spec", "specs"]);
const TYPE_DIR_SEGMENTS = new Set(["types", "@types", "typings"]);
const DOC_DIR_SEGMENTS = new Set(["doc", "docs", "documentation"]);
const CI_DIR_SEGMENTS = new Set([
  ".github",
  ".circleci",
  ".gitlab",
  ".husky",
  "ci",
  "build",
  "scripts",
]);

function normalize(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function getSegments(normalizedPath: string): string[] {
  return normalizedPath.toLowerCase().split("/").filter(Boolean);
}

function isTypeDeclarationFile(normalizedPath: string): boolean {
  const lower = normalizedPath.toLowerCase();
  if (/\.(d\.(ts|mts|cts)|types?\.(ts|tsx|mts|cts|js|mjs|cjs))$/.test(lower)) {
    return true;
  }
  const dirSegments = getSegments(normalizedPath).slice(0, -1);
  return dirSegments.some((seg) => TYPE_DIR_SEGMENTS.has(seg));
}

function isTestFile(normalizedPath: string): boolean {
  const lower = normalizedPath.toLowerCase();
  const segments = getSegments(normalizedPath);
  const fileName = segments[segments.length - 1] ?? "";
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(fileName)) {
    return true;
  }
  return (
    segments.slice(0, -1).some((seg) => TEST_DIR_SEGMENTS.has(seg)) &&
    /\.[cm]?[jt]sx?$/.test(lower)
  );
}

function isCiBuildReleaseFile(normalizedPath: string): boolean {
  const segments = getSegments(normalizedPath);
  const fileName = segments[segments.length - 1] ?? "";
  const dirSegments = segments.slice(0, -1);

  if (fileName === ".gitlab-ci.yml" || fileName === "azure-pipelines.yml") {
    return true;
  }
  if (fileName === "dependabot.yml" || fileName === "dependabot.yaml") {
    return true;
  }
  if (CI_BUILD_EXACT_NAMES.has(fileName)) {
    return true;
  }
  if (CI_BUILD_CONFIG_REGEX.test(fileName)) {
    return true;
  }
  if (fileName.endsWith(".yml") || fileName.endsWith(".yaml")) {
    if (dirSegments.includes(".github") || dirSegments.includes("workflows")) {
      return true;
    }
  }
  return dirSegments.some((seg) => CI_DIR_SEGMENTS.has(seg));
}

function isDependencyManifestFile(normalizedPath: string): boolean {
  const segments = getSegments(normalizedPath);
  const fileName = segments[segments.length - 1] ?? "";
  return DEPENDENCY_FILENAMES.has(fileName);
}

function isDocumentationFile(normalizedPath: string): boolean {
  const segments = getSegments(normalizedPath);
  const fileName = segments[segments.length - 1] ?? "";
  const ext = path.posix.extname(fileName);
  const baseName = ext ? fileName.slice(0, -ext.length) : fileName;

  if (ext === ".md" || ext === ".mdx" || ext === ".rst") {
    return true;
  }
  if (DOC_FILENAMES.has(baseName)) {
    return true;
  }
  return segments.slice(0, -1).some((seg) => DOC_DIR_SEGMENTS.has(seg));
}

function isSourceCodeFile(normalizedPath: string): boolean {
  const ext = path.posix.extname(normalizedPath.toLowerCase());
  return SOURCE_EXTENSIONS.has(ext);
}

function getFileRole(filePath: string): FileRole {
  const normalized = normalize(filePath);
  if (isTypeDeclarationFile(normalized)) {
    return "type-declaration";
  }
  if (isTestFile(normalized)) {
    return "test";
  }
  if (isDependencyManifestFile(normalized)) {
    return "dependency-manifest";
  }
  if (isCiBuildReleaseFile(normalized)) {
    return "ci-build-release";
  }
  if (isDocumentationFile(normalized)) {
    return "documentation";
  }
  if (isSourceCodeFile(normalized)) {
    return "source";
  }
  return "other";
}

function buildResult(
  category: RelationshipCategory,
  reason: string,
): RelationshipClassification {
  return {
    category,
    label: RELATIONSHIP_CATEGORY_LABELS[category],
    reason,
  };
}

function hasRolePair(
  roleA: FileRole,
  roleB: FileRole,
  expected1: FileRole,
  expected2: FileRole,
): boolean {
  return (
    (roleA === expected1 && roleB === expected2) ||
    (roleA === expected2 && roleB === expected1)
  );
}

function pickByRole(
  normA: string,
  roleA: FileRole,
  normB: string,
  roleB: FileRole,
  target: FileRole,
): string {
  return roleA === target ? normA : roleB === target ? normB : normA;
}

/**
 * Heuristically classifies a co-changed file pair using BOTH files' roles
 * derived from paths and extensions. Classifications are descriptive labels
 * only and do NOT prove functional coupling.
 */
export function classifyFilePair(
  fileA: string,
  fileB: string,
): RelationshipClassification {
  const normA = normalize(fileA);
  const normB = normalize(fileB);
  const roleA = getFileRole(normA);
  const roleB = getFileRole(normB);

  // 1. Documentation <-> Documentation
  if (roleA === "documentation" && roleB === "documentation") {
    return buildResult(
      "documentation",
      `Heuristic match: both "${normA}" and "${normB}" match documentation paths or extensions.`,
    );
  }

  // 2. Test <-> Documentation (e.g. fetch.test.js <-> PRE_RELEASE_DOCS.md)
  if (hasRolePair(roleA, roleB, "test", "documentation")) {
    const testFile = pickByRole(normA, roleA, normB, roleB, "test");
    const docFile = pickByRole(normA, roleA, normB, roleB, "documentation");
    return buildResult(
      "test-documentation",
      `Heuristic match: "${testFile}" (test) paired with "${docFile}" (documentation).`,
    );
  }

  // 3. Source / Type Declaration <-> Documentation (e.g. fetch.js <-> PRE_RELEASE_CHANGELOG.md)
  if (
    hasRolePair(roleA, roleB, "source", "documentation") ||
    hasRolePair(roleA, roleB, "type-declaration", "documentation")
  ) {
    const docFile = pickByRole(normA, roleA, normB, roleB, "documentation");
    const codeFile = docFile === normA ? normB : normA;
    const codeRole = docFile === normA ? roleB : roleA;
    return buildResult(
      "source-documentation",
      `Heuristic match: "${codeFile}" (${codeRole}) paired with "${docFile}" (documentation).`,
    );
  }

  // 4. API / Type Declarations (type-declaration paired with type-declaration, source, or test)
  if (
    (roleA === "type-declaration" &&
      (roleB === "type-declaration" || roleB === "source" || roleB === "test")) ||
    (roleB === "type-declaration" &&
      (roleA === "source" || roleA === "test"))
  ) {
    const typeFile = pickByRole(normA, roleA, normB, roleB, "type-declaration");
    const otherFile = typeFile === normA ? normB : normA;
    const otherRole = typeFile === normA ? roleB : roleA;
    return buildResult(
      "api-types",
      `Heuristic match: "${typeFile}" (type declaration) paired with "${otherFile}" (${otherRole}).`,
    );
  }

  // 5. Source <-> Test
  if (hasRolePair(roleA, roleB, "source", "test")) {
    const sourceFile = pickByRole(normA, roleA, normB, roleB, "source");
    const testFile = pickByRole(normA, roleA, normB, roleB, "test");
    return buildResult(
      "source-test",
      `Heuristic match: "${sourceFile}" (source) paired with "${testFile}" (test).`,
    );
  }

  // 6. CI / Build / Release
  if (roleA === "ci-build-release" || roleB === "ci-build-release") {
    const ciFile = pickByRole(normA, roleA, normB, roleB, "ci-build-release");
    const otherFile = ciFile === normA ? normB : normA;
    const otherRole = ciFile === normA ? roleB : roleA;
    return buildResult(
      "ci-build-release",
      `Heuristic match: "${ciFile}" (CI/build/release) paired with "${otherFile}" (${otherRole}).`,
    );
  }

  // 7. Dependency Management (package manifests & lockfiles)
  if (roleA === "dependency-manifest" || roleB === "dependency-manifest") {
    const depFile = pickByRole(normA, roleA, normB, roleB, "dependency-manifest");
    const otherFile = depFile === normA ? normB : normA;
    const otherRole = depFile === normA ? roleB : roleA;
    return buildResult(
      "dependency-management",
      `Heuristic match: "${depFile}" (package manifest/lockfile) paired with "${otherFile}" (${otherRole}).`,
    );
  }

  // 8. Source <-> Source
  if (roleA === "source" && roleB === "source") {
    return buildResult(
      "source-source",
      `Heuristic match: both "${normA}" and "${normB}" match source code file extensions.`,
    );
  }

  // 9. Fallback (e.g. test <-> test or non-code assets)
  return buildResult(
    "other",
    `Heuristic match: "${normA}" (${roleA}) paired with "${normB}" (${roleB}) has no specific pair category.`,
  );
}
