import "../scripts/register-ts.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import zlib from "node:zlib";

const { parseGitHubUrl, isGitHubUrlLike } = await import(
  "../src/git/githubUrl.ts"
);
const { extractGitHubTarball } = await import("../src/git/tarExtractor.ts");
const {
  fetchGitHubRepoMetadata,
  fetchGitHubCommitHistory,
  GitHubAnalysisError,
} = await import("../src/git/githubAnalyzer.ts");
const { analyzeDependencies } = await import(
  "../src/engine/analyzeDependencies.ts"
);
const { buildImpactReport } = await import("../src/impact/impactReport.ts");

function makeTarEntry({ name, content = "", typeFlag = "0", prefix = "" }) {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, Math.min(Buffer.byteLength(name), 100), "utf8");
  header.write("0000644\0", 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  const body = Buffer.from(content, "utf8");
  header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  header.write("00000000000\0", 136, 12, "ascii");
  header.write(typeFlag, 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  if (prefix) {
    header.write(prefix, 345, Math.min(Buffer.byteLength(prefix), 155), "utf8");
  }

  const padding = (512 - (body.length % 512)) % 512;
  return Buffer.concat([header, body, Buffer.alloc(padding, 0)]);
}

function makeTarGz(entries) {
  const tar = Buffer.concat([...entries.map(makeTarEntry), Buffer.alloc(1024, 0)]);
  return zlib.gzipSync(tar);
}

function mockJsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

describe("githubUrl", () => {
  it("parses valid GitHub repository URLs including .git and /tree/<ref>", () => {
    assert.deepEqual(parseGitHubUrl("https://github.com/vercel/next.js"), {
      owner: "vercel",
      repo: "next.js",
      ref: undefined,
      canonicalUrl: "https://github.com/vercel/next.js",
    });
    assert.deepEqual(parseGitHubUrl("https://github.com/owner/repo.git/"), {
      owner: "owner",
      repo: "repo",
      ref: undefined,
      canonicalUrl: "https://github.com/owner/repo",
    });
    assert.deepEqual(parseGitHubUrl("github.com/owner/repo/tree/release/v2"), {
      owner: "owner",
      repo: "repo",
      ref: "release/v2",
      canonicalUrl: "https://github.com/owner/repo",
    });
    assert.equal(isGitHubUrlLike("https://github.com/owner/repo"), true);
    assert.equal(isGitHubUrlLike("C:\\local\\repo"), false);
  });

  it("rejects invalid hosts, schemes, credentials, reserved paths, and malformed refs", () => {
    assert.equal(parseGitHubUrl("http://github.com/owner/repo"), null);
    assert.equal(parseGitHubUrl("https://gitlab.com/owner/repo"), null);
    assert.equal(parseGitHubUrl("https://user:pass@github.com/owner/repo"), null);
    assert.equal(parseGitHubUrl("https://github.com/owner"), null);
    assert.equal(parseGitHubUrl("https://github.com/settings/profile"), null);
    assert.equal(parseGitHubUrl("https://github.com/owner/repo/blob/main/index.js"), null);
    assert.equal(parseGitHubUrl("https://github.com/owner/repo/tree/../secret"), null);
    assert.equal(parseGitHubUrl("javascript:alert(1)"), null);
  });
});

describe("tarExtractor", () => {
  it("extracts only supported JS/TS files, strips GitHub wrapper dir, skips symlinks and node_modules", () => {
    const gz = makeTarGz([
      {
        name: "owner-repo-abc123/src/index.ts",
        content: `import { add } from "./math"; export const total = add(1, 2);`,
      },
      {
        name: "math.ts",
        prefix: "owner-repo-abc123/src",
        content: `export const add = (a: number, b: number) => a + b;`,
      },
      {
        name: "owner-repo-abc123/README.md",
        content: "# Ignored markdown",
      },
      {
        name: "owner-repo-abc123/node_modules/pkg/index.js",
        content: "module.exports = {};",
      },
      {
        name: "owner-repo-abc123/src/link.ts",
        typeFlag: "2",
      },
    ]);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "blastradius-tar-test-"));
    try {
      const result = extractGitHubTarball(gz, tempDir);
      assert.equal(result.extractedFiles, 2);

      const deps = analyzeDependencies(tempDir);
      assert.deepEqual(deps.files, ["src/index.ts", "src/math.ts"]);
      assert.deepEqual(deps.nodes["src/index.ts"].dependencies, ["src/math.ts"]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("rejects path traversal entries and enforces file-count limits", () => {
    const traversalGz = makeTarGz([
      { name: "owner-repo-sha/../../evil.ts", content: "export const bad = 1;" },
    ]);
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "blastradius-tar-sec-"));
    try {
      assert.throws(() => extractGitHubTarball(traversalGz, tempDir), /Unsafe path/);

      const manyGz = makeTarGz([
        { name: "owner-repo-sha/a.ts", content: "1" },
        { name: "owner-repo-sha/b.ts", content: "2" },
        { name: "owner-repo-sha/c.ts", content: "3" },
      ]);
      assert.throws(
        () => extractGitHubTarball(manyGz, tempDir, { maxExtractedFiles: 2 }),
        /limit exceeded/,
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("githubAnalyzer", () => {
  it("fetches commits via REST API, excludes merges & large commits, and reuses co-change math", async () => {
    const detailsBySha = {
      c1: {
        sha: "c1",
        commit: { message: "feat: update a and b\n\nextra body", author: { date: "2026-12-01T10:00:00Z" } },
        files: [{ filename: "src/a.ts" }, { filename: "src/b.ts" }],
      },
      c2: {
        sha: "c2",
        commit: { message: "feat: update a and b again", author: { date: "2026-12-02T10:00:00Z" } },
        files: [{ filename: "src/a.ts" }, { filename: "src/b.ts" }, { filename: "src/c.ts" }],
      },
      c3: {
        sha: "c3",
        commit: { message: "chore: bulk format", author: { date: "2026-12-03T10:00:00Z" } },
        files: [
          { filename: "src/a.ts" },
          { filename: "src/b.ts" },
          { filename: "src/c.ts" },
          { filename: "src/d.ts" },
        ],
      },
    };

    const fetchImpl = async (url) => {
      const target = String(url);
      if (target.endsWith("/repos/demo/proj")) {
        return mockJsonResponse(
          { private: false, default_branch: "main", size: 120, html_url: "https://github.com/demo/proj" },
          200,
          { "x-ratelimit-limit": "60", "x-ratelimit-remaining": "59" },
        );
      }
      if (target.includes("/commits?")) {
        return mockJsonResponse(
          [
            { sha: "merge1", parents: [{ sha: "p1" }, { sha: "p2" }] },
            { sha: "c1", parents: [{ sha: "p1" }] },
            { sha: "c2", parents: [{ sha: "c1" }] },
            { sha: "c3", parents: [{ sha: "c2" }] },
          ],
          200,
          { "x-ratelimit-limit": "60", "x-ratelimit-remaining": "58" },
        );
      }
      for (const [sha, body] of Object.entries(detailsBySha)) {
        if (target.endsWith(`/commits/${sha}`)) {
          return mockJsonResponse(body, 200, {
            "x-ratelimit-limit": "60",
            "x-ratelimit-remaining": "55",
          });
        }
      }
      return mockJsonResponse({ message: "Not Found" }, 404);
    };

    const parsed = parseGitHubUrl("https://github.com/demo/proj");
    const { metadata, ctx } = await fetchGitHubRepoMetadata({ parsed, fetchImpl });
    const history = await fetchGitHubCommitHistory(metadata, ctx, {
      maxCommits: 10,
      maxFilesPerCommit: 3,
      minSharedCommits: 1,
    });

    assert.equal(history.analysis.summary.totalCommitsScanned, 3);
    assert.equal(history.analysis.summary.analyzedCommits, 2);
    assert.equal(history.analysis.summary.skippedLargeCommits, 1);

    const ab = history.analysis.pairs.find(
      (p) => p.fileA === "src/a.ts" && p.fileB === "src/b.ts",
    );
    assert.ok(ab);
    assert.equal(ab.sharedCommits, 2);
    assert.equal(ab.coChangeFrequency, 1);
    assert.equal(ab.sampleCommits[0].subject, "feat: update a and b");

    // Verify full compatibility with buildImpactReport.
    const deps = {
      rootDir: metadata.url,
      files: ["src/a.ts", "src/b.ts", "src/c.ts"],
      nodes: {
        "src/a.ts": { path: "src/a.ts", dependencies: [], dependents: [], externalDependencies: [], unresolvedImports: [] },
        "src/b.ts": { path: "src/b.ts", dependencies: [], dependents: [], externalDependencies: [], unresolvedImports: [] },
        "src/c.ts": { path: "src/c.ts", dependencies: [], dependents: [], externalDependencies: [], unresolvedImports: [] },
      },
      edges: [],
      errors: [],
      summary: { totalFiles: 3, totalEdges: 0, internalEdges: 0, externalEdges: 0, unresolvedEdges: 0, circularDependencies: [] },
    };
    const impact = buildImpactReport(deps, history.analysis);
    assert.equal(impact.hiddenRelationships.length, 1);
    assert.equal(impact.hiddenRelationships[0].fileA, "src/a.ts");
  });

  it("maps 404, private repo, oversized repo, and rate-limit responses to clear errors", async () => {
    const parsed = parseGitHubUrl("https://github.com/demo/proj");

    await assert.rejects(
      () =>
        fetchGitHubRepoMetadata({
          parsed,
          fetchImpl: async () => mockJsonResponse({ message: "Not Found" }, 404),
        }),
      (err) => err instanceof GitHubAnalysisError && err.statusCode === 404,
    );

    await assert.rejects(
      () =>
        fetchGitHubRepoMetadata({
          parsed,
          fetchImpl: async () =>
            mockJsonResponse({ private: true, default_branch: "main", size: 10 }, 200),
        }),
      (err) => err instanceof GitHubAnalysisError && err.statusCode === 403 && /private/i.test(err.message),
    );

    await assert.rejects(
      () =>
        fetchGitHubRepoMetadata({
          parsed,
          fetchImpl: async () =>
            mockJsonResponse({ private: false, default_branch: "main", size: 99_999 }, 200),
        }),
      (err) => err instanceof GitHubAnalysisError && err.statusCode === 413 && /too large/i.test(err.message),
    );

    const resetEpoch = String(Math.floor(Date.now() / 1000) + 600);
    await assert.rejects(
      () =>
        fetchGitHubRepoMetadata({
          parsed,
          fetchImpl: async () =>
            mockJsonResponse({ message: "rate limit exceeded" }, 403, {
              "x-ratelimit-remaining": "0",
              "x-ratelimit-limit": "60",
              "x-ratelimit-reset": resetEpoch,
            }),
        }),
      (err) => err instanceof GitHubAnalysisError && err.statusCode === 429 && /rate limit/i.test(err.message),
    );
  });

  it("returns empty analysis gracefully for an empty GitHub repository (409)", async () => {
    const parsed = parseGitHubUrl("https://github.com/demo/empty");
    const fetchImpl = async (url) => {
      if (String(url).endsWith("/repos/demo/empty")) {
        return mockJsonResponse({ private: false, default_branch: "main", size: 0 });
      }
      return mockJsonResponse({ message: "Git Repository is empty." }, 409);
    };

    const { metadata, ctx } = await fetchGitHubRepoMetadata({ parsed, fetchImpl });
    const history = await fetchGitHubCommitHistory(metadata, ctx);
    assert.equal(history.analysis.summary.analyzedCommits, 0);
    assert.deepEqual(history.analysis.pairs, []);
  });
});
