import "../scripts/register-ts.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

const {
  parseGitLogOutput,
  computeCoChangePairs,
  DEFAULT_GIT_HISTORY_OPTIONS,
} = await import("../src/git/gitHistoryAnalyzer.ts");
const { analyzeGitHistory, formatGitHistoryAnalysis } = await import(
  "../src/engine/analyzeGitHistory.ts"
);

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blastradius-git-test-"));
  const git = (args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

  git(["init", "-b", "main"]);
  git(["config", "user.name", "BlastRadius Test"]);
  git(["config", "user.email", "test@blastradius.local"]);

  const commitFiles = (files, message) => {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(dir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, "utf8");
    }
    git(["add", "."]);
    git(["commit", "-m", message]);
  };

  return {
    dir,
    git,
    commitFiles,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

describe("gitHistoryAnalyzer", () => {
  it("parses git log records with delimiters in commit subjects and deduplicates files", () => {
    const raw = [
      "\x1eabc123\x1f2026-01-10T10:00:00+00:00\x1ffeat: update auth | billing",
      "src\\auth.ts",
      "src/billing.ts",
      "src/auth.ts",
      "",
      "\x1edef456\x1f2026-01-09T10:00:00+00:00\x1fdocs: update readme",
      "README.md",
    ].join("\n");

    const commits = parseGitLogOutput(raw);
    assert.equal(commits.length, 2);
    assert.equal(commits[0].hash, "abc123");
    assert.equal(commits[0].subject, "feat: update auth | billing");
    assert.deepEqual(commits[0].files, ["src/auth.ts", "src/billing.ts"]);
    assert.deepEqual(commits[1].files, ["README.md"]);
  });

  it("identifies co-changing pairs and calculates shared commits, Jaccard frequency, and ratios", () => {
    const repo = createTempRepo();
    try {
      // Commit 1: a + b
      repo.commitFiles({ "src/a.ts": "1", "src/b.ts": "1" }, "feat: initial a and b");
      // Commit 2: a + b + c
      repo.commitFiles(
        { "src/a.ts": "2", "src/b.ts": "2", "src/c.ts": "1" },
        "feat: update a b c",
      );
      // Commit 3: a only
      repo.commitFiles({ "src/a.ts": "3" }, "fix: tweak a");

      const result = analyzeGitHistory(repo.dir);

      assert.equal(result.summary.totalCommitsScanned, 3);
      assert.equal(result.summary.analyzedCommits, 3);
      assert.equal(result.summary.skippedLargeCommits, 0);
      assert.deepEqual(result.fileCommitCounts, {
        "src/a.ts": 3,
        "src/b.ts": 2,
        "src/c.ts": 1,
      });

      const ab = result.pairs.find(
        (p) => p.fileA === "src/a.ts" && p.fileB === "src/b.ts",
      );
      assert.ok(ab);
      assert.equal(ab.sharedCommits, 2);
      assert.equal(ab.fileACommits, 3);
      assert.equal(ab.fileBCommits, 2);
      // Jaccard = 2 / (3 + 2 - 2) = 0.6667
      assert.equal(ab.coChangeFrequency, 0.6667);
      // P(b | a) = 2/3, P(a | b) = 2/2
      assert.equal(ab.fileACommitRatio, 0.6667);
      assert.equal(ab.fileBCommitRatio, 1);
      assert.equal(ab.sampleCommits.length, 2);
      assert.equal(ab.sampleCommits[0].subject, "feat: update a b c");

      const formatted = formatGitHistoryAnalysis(result);
      assert.match(formatted, /src\/a\.ts\s+<->\s+src\/b\.ts/);
      assert.match(formatted, /66\.7%/);
    } finally {
      repo.cleanup();
    }
  });

  it("excludes merge commits from co-change counts", () => {
    const repo = createTempRepo();
    try {
      repo.commitFiles({ "base.ts": "0" }, "chore: base");

      repo.git(["checkout", "-b", "feature"]);
      repo.commitFiles({ "feature.ts": "1" }, "feat: add feature");

      repo.git(["checkout", "main"]);
      repo.commitFiles({ "main.ts": "1" }, "feat: add main");

      repo.git(["merge", "--no-ff", "feature", "-m", "merge feature"]);

      const result = analyzeGitHistory(repo.dir);

      assert.equal(result.summary.totalCommitsScanned, 3);
      // Merge commit combined feature.ts and main.ts, so no pair should exist.
      assert.equal(result.pairs.length, 0);
    } finally {
      repo.cleanup();
    }
  });

  it("skips noisy commits exceeding maxFilesPerCommit", () => {
    const repo = createTempRepo();
    try {
      repo.commitFiles({ "a.ts": "1", "b.ts": "1" }, "feat: paired change");
      repo.commitFiles(
        {
          "a.ts": "2",
          "b.ts": "2",
          "c.ts": "1",
          "d.ts": "1",
        },
        "chore: bulk format 4 files",
      );

      const result = analyzeGitHistory(repo.dir, { maxFilesPerCommit: 3 });

      assert.equal(result.summary.totalCommitsScanned, 2);
      assert.equal(result.summary.analyzedCommits, 1);
      assert.equal(result.summary.skippedLargeCommits, 1);
      assert.equal(result.pairs.length, 1);
      assert.equal(result.pairs[0].fileA, "a.ts");
      assert.equal(result.pairs[0].fileB, "b.ts");
      assert.equal(result.pairs[0].sharedCommits, 1);
      assert.equal(result.fileCommitCounts["c.ts"], undefined);
    } finally {
      repo.cleanup();
    }
  });

  it("filters out weak pairs using minSharedCommits and caps sampleCommits", () => {
    const commits = [
      { hash: "1", date: "d1", subject: "c1", files: ["a.ts", "b.ts", "c.ts"] },
      { hash: "2", date: "d2", subject: "c2", files: ["a.ts", "b.ts"] },
      { hash: "3", date: "d3", subject: "c3", files: ["a.ts", "b.ts"] },
    ];

    const result = computeCoChangePairs(commits, {
      ...DEFAULT_GIT_HISTORY_OPTIONS,
      minSharedCommits: 2,
      maxSampleCommitsPerPair: 2,
    });

    assert.equal(result.pairs.length, 1);
    assert.equal(result.pairs[0].fileA, "a.ts");
    assert.equal(result.pairs[0].fileB, "b.ts");
    assert.equal(result.pairs[0].sharedCommits, 3);
    assert.equal(result.pairs[0].sampleCommits.length, 2);
  });

  it("returns an empty analysis for a valid Git repository with zero commits", () => {
    const repo = createTempRepo();
    try {
      const result = analyzeGitHistory(repo.dir);
      assert.equal(result.summary.totalCommitsScanned, 0);
      assert.equal(result.summary.analyzedCommits, 0);
      assert.equal(result.summary.uniqueFiles, 0);
      assert.deepEqual(result.pairs, []);
    } finally {
      repo.cleanup();
    }
  });

  it("throws descriptive errors for invalid directories, non-Git folders, and bad options", () => {
    const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), "blastradius-nongit-"));
    try {
      assert.throws(
        () => analyzeGitHistory(path.join(os.tmpdir(), "blastradius-missing-repo-xyz")),
        /Cannot access repository directory/,
      );
      assert.throws(
        () => analyzeGitHistory(path.resolve("package.json")),
        /is not a directory/,
      );
      assert.throws(
        () => analyzeGitHistory(nonGitDir),
        /not a valid Git repository/,
      );
      assert.throws(
        () => analyzeGitHistory(nonGitDir, { maxFilesPerCommit: 1 }),
        /maxFilesPerCommit/,
      );
      assert.throws(
        () => analyzeGitHistory(nonGitDir, { minSharedCommits: 0 }),
        /minSharedCommits/,
      );
    } finally {
      fs.rmSync(nonGitDir, { recursive: true, force: true });
    }
  });
});
