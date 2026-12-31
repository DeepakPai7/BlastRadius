import "../scripts/register-ts.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const {
  classifyFilePair,
  RELATIONSHIP_CATEGORY_ORDER,
} = await import("../src/impact/relationshipClassifier.ts");
const { buildImpactReport } = await import("../src/impact/impactReport.ts");

describe("relationshipClassifier", () => {
  it("classifies API / type declaration pairs", () => {
    assert.equal(
      classifyFilePair("index.d.ts", "lib/axios.js").category,
      "api-types",
    );
    assert.equal(
      classifyFilePair("index.d.ts", "index.d.cts").category,
      "api-types",
    );
    assert.equal(
      classifyFilePair("src/types/user.ts", "src/service.ts").category,
      "api-types",
    );
    assert.match(
      classifyFilePair("index.d.ts", "lib/axios.js").reason,
      /heuristic/i,
    );
  });

  it("classifies source-to-test pairs and leaves test-to-test as other", () => {
    assert.equal(
      classifyFilePair("lib/core/Axios.js", "test/specs/core/Axios.spec.js").category,
      "source-test",
    );
    assert.equal(
      classifyFilePair("src/utils/math.ts", "src/utils/math.test.ts").category,
      "source-test",
    );
    assert.equal(
      classifyFilePair("test/a.spec.js", "test/b.spec.js").category,
      "other",
    );
  });

  it("distinguishes mixed documentation pairs instead of collapsing them all into Documentation", () => {
    const sourceDoc = classifyFilePair(
      "lib/adapters/fetch.js",
      "PRE_RELEASE_CHANGELOG.md",
    );
    assert.equal(sourceDoc.category, "source-documentation");
    assert.equal(sourceDoc.label, "Source ↔ Documentation");

    const testDoc = classifyFilePair(
      "PRE_RELEASE_DOCS.md",
      "tests/unit/adapters/fetch.test.js",
    );
    assert.equal(testDoc.category, "test-documentation");
    assert.equal(testDoc.label, "Test ↔ Documentation");

    const typeDoc = classifyFilePair("index.d.ts", "README.md");
    assert.equal(typeDoc.category, "source-documentation");

    const docDoc = classifyFilePair(
      "PRE_RELEASE_CHANGELOG.md",
      "PRE_RELEASE_DOCS.md",
    );
    assert.equal(docDoc.category, "documentation");
    assert.equal(docDoc.label, "Documentation ↔ Documentation");

    assert.equal(
      classifyFilePair("README.md", "CHANGELOG.md").category,
      "documentation",
    );
    assert.equal(
      classifyFilePair("LICENSE", "README.md").category,
      "documentation",
    );
  });

  it("classifies dependency management pairs", () => {
    assert.equal(
      classifyFilePair("package.json", "package-lock.json").category,
      "dependency-management",
    );
    assert.equal(
      classifyFilePair("package.json", "README.md").category,
      "dependency-management",
    );
    assert.equal(
      classifyFilePair("pnpm-lock.yaml", "package.json").category,
      "dependency-management",
    );
  });

  it("classifies CI, build, and release pairs and applies deterministic precedence", () => {
    assert.equal(
      classifyFilePair(".github/workflows/ci.yml", "package.json").category,
      "ci-build-release",
    );
    assert.equal(
      classifyFilePair("rollup.config.js", "tsconfig.json").category,
      "ci-build-release",
    );
    assert.equal(
      classifyFilePair("scripts/release.js", "CHANGELOG.md").category,
      "ci-build-release",
    );
    assert.equal(
      classifyFilePair(".github\\workflows\\publish.yml", "src\\index.ts").category,
      "ci-build-release",
    );
  });

  it("classifies source-to-source pairs and leaves non-code assets paired with docs as other", () => {
    const sourcePair = classifyFilePair(
      "lib/adapters/http.js",
      "lib/helpers/buildURL.js",
    );
    assert.equal(sourcePair.category, "source-source");
    assert.equal(sourcePair.label, "Source ↔ Source");

    const assetDoc = classifyFilePair(
      "README.md",
      "docs/screenshots/dashboard-overview.png",
    );
    assert.equal(assetDoc.category, "documentation");

    const rootAssetDoc = classifyFilePair("README.md", "banner.png");
    assert.equal(rootAssetDoc.category, "other");

    assert.equal(RELATIONSHIP_CATEGORY_ORDER.length, 9);
  });

  it("attaches classification in buildImpactReport without altering co-change math", () => {
    const deps = {
      rootDir: "/repo",
      files: ["lib/axios.js"],
      nodes: {
        "lib/axios.js": {
          path: "lib/axios.js",
          dependencies: [],
          dependents: [],
          externalDependencies: [],
          unresolvedImports: [],
        },
      },
      edges: [],
      errors: [],
      summary: {
        totalFiles: 1,
        totalEdges: 0,
        internalEdges: 0,
        externalEdges: 0,
        unresolvedEdges: 0,
        circularDependencies: [],
      },
    };
    const git = {
      repoPath: "/repo",
      options: {
        maxCommits: 500,
        maxFilesPerCommit: 20,
        minSharedCommits: 1,
        maxSampleCommitsPerPair: 5,
      },
      fileCommitCounts: { "index.d.ts": 3, "lib/axios.js": 4 },
      pairs: [
        {
          fileA: "index.d.ts",
          fileB: "lib/axios.js",
          sharedCommits: 3,
          fileACommits: 3,
          fileBCommits: 4,
          coChangeFrequency: 0.75,
          fileACommitRatio: 1,
          fileBCommitRatio: 0.75,
          sampleCommits: [
            { hash: "abc1234", date: "2026-01-01", subject: "sync types" },
          ],
        },
      ],
      summary: {
        totalCommitsScanned: 6,
        analyzedCommits: 6,
        skippedLargeCommits: 0,
        uniqueFiles: 2,
        totalPairs: 1,
      },
    };

    const impact = buildImpactReport(deps, git);
    assert.equal(impact.hiddenRelationships.length, 1);
    const rel = impact.hiddenRelationships[0];
    assert.equal(rel.sharedCommits, 3);
    assert.equal(rel.coChangeFrequency, 0.75);
    assert.equal(rel.fileACommitRatio, 1);
    assert.equal(rel.fileBCommitRatio, 0.75);
    assert.equal(rel.classification.category, "api-types");
    assert.equal(rel.classification.label, "API / Type Declarations");
  });
});
