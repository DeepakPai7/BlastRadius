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
  "dependency-management": "Dependency Management",
  documentation: "Documentation",
  "ci-build-release": "CI / Build / Release",
  other: "Other / Unclassified",
};

export const RELATIONSHIP_CATEGORY_ORDER: readonly RelationshipCategory[] = [
  "api-types",
  "source-test",
  "dependency-management",
  "documentation",
  "ci-build-release",
  "other",
] as const;

type FileRole =
  | "type-declaration"
  | "test"
  | "ci-build-release"
  | "dependency-manifest"
  | "documentation"
  | "source";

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
  return segments.slice(0, -1).some((seg) => TEST_DIR_SEGMENTS.has(seg)) &&
    /\.[cm]?[jt]sx?$/.test(lower);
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
  return "source";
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

/**
 * Heuristically classifies a co-changed file pair based on file paths and extensions.
 * Classifications are descriptive labels only and do not prove functional coupling.
 */
export function classifyFilePair(
  fileA: string,
  fileB: string,
): RelationshipClassification {
  const normA = normalize(fileA);
  const normB = normalize(fileB);
  const roleA = getFileRole(normA);
  const roleB = getFileRole(normB);

  // 1. API / Type declarations
  if (roleA === "type-declaration" || roleB === "type-declaration") {
    const typeFile = roleA === "type-declaration" ? normA : normB;
    return buildResult(
      "api-types",
      `Heuristic match: "${typeFile}" matches a type-declaration path or extension.`,
    );
  }

  // 2. Source <-> Test (strictly one test file paired with one non-test source file)
  if (
    (roleA === "test" && roleB === "source") ||
    (roleB === "test" && roleA === "source")
  ) {
    const testFile = roleA === "test" ? normA : normB;
    const sourceFile = roleA === "source" ? normA : normB;
    return buildResult(
      "source-test",
      `Heuristic match: "${sourceFile}" (source path) paired with "${testFile}" (test path).`,
    );
  }

  // 3. CI / Build / Release
  if (roleA === "ci-build-release" || roleB === "ci-build-release") {
    const ciFile = roleA === "ci-build-release" ? normA : normB;
    return buildResult(
      "ci-build-release",
      `Heuristic match: "${ciFile}" matches a CI, build, or release config/script path.`,
    );
  }

  // 4. Dependency management (package manifests & lockfiles)
  if (roleA === "dependency-manifest" || roleB === "dependency-manifest") {
    const depFile = roleA === "dependency-manifest" ? normA : normB;
    return buildResult(
      "dependency-management",
      `Heuristic match: "${depFile}" is a package manifest or lockfile.`,
    );
  }

  // 5. Documentation
  if (roleA === "documentation" || roleB === "documentation") {
    const docFile = roleA === "documentation" ? normA : normB;
    return buildResult(
      "documentation",
      `Heuristic match: "${docFile}" matches a documentation path or extension.`,
    );
  }

  // 6. Fallback
  return buildResult(
    "other",
    "No specific file-path heuristic matched this pair.",
  );
}
