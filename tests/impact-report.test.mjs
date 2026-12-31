import "../scripts/register-ts.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

const { analyzeDependencies } = await import(
  "../src/engine/analyzeDependencies.ts"
);
const { analyzeGitHistory } = await import(
  "../src/engine/analyzeGitHistory.ts"
);
const {
  buildImpactReport,
  MIN_SHARED_COMMITS_FOR_MEANINGFUL,
  MIN_COMMITS_FOR_RELIABLE_HISTORY,
} = await import("../src/impact/impactReport.ts");

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blastradius-impact-test-"));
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
    commitFiles,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

describe("impactReport history quality", () => {
  it("excludes single-commit pairs from meaningful hidden-coupling findings while preserving raw data", () => {
    const repo = createTempRepo();
    try {
      repo.commitFiles(
        {
          "src/a.ts": "export const a = 1;",
          "src/b.ts": "export const b = 2;",
          "src/c.ts": "export const c = 3;",
          "src/d.ts": "export const d = 4;",
        },
        "chore: initial commit",
      );

      const deps = analyzeDependencies(repo.dir);
      const git = analyzeGitHistory(repo.dir);
      const impact = buildImpactReport(deps, git);

      assert.equal(impact.historyQuality.analyzedCommits, 1);
      assert.equal(impact.historyQuality.isInsufficient, true);
      assert.match(impact.historyQuality.warningMessage ?? "", /only 1 analyzed commit/i);
      assert.equal(
        impact.historyQuality.minSharedCommitsForMeaningful,
        MIN_SHARED_COMMITS_FOR_MEANINGFUL,
      );

      // 4 files in 1 commit => 6 raw pairs with sharedCommits === 1.
      assert.equal(impact.rawCoChangePairs.length, 6);
      assert.equal(impact.hiddenRelationships.length, 0);
      assert.equal(impact.reinforcedRelationships.length, 0);
      assert.equal(impact.historyQuality.weakPairCount, 6);
      assert.ok(
        impact.rawCoChangePairs.every(
          (pair) => pair.evidenceStrength === "weak" && /weak evidence/i.test(pair.historicalReason),
        ),
      );
      // File summaries retain partners tagged as weak rather than meaningful.
      assert.ok(
        impact.fileSummaries["src/a.ts"].coChangePartners.every(
          (p) => p.evidenceStrength === "weak",
        ),
      );
    } finally {
      repo.cleanup();
    }
  });

  it("promotes recurring >=2-commit pairs while flagging <5-commit history as limited", () => {
    const repo = createTempRepo();
    try {
      repo.commitFiles(
        { "src/a.ts": "1", "src/b.ts": "1" },
        "feat: update a and b",
      );
      repo.commitFiles(
        { "src/a.ts": "2", "src/b.ts": "2", "src/c.ts": "1" },
        "feat: update a, b, and c",
      );
      repo.commitFiles({ "src/c.ts": "2" }, "fix: update c");

      const deps = analyzeDependencies(repo.dir);
      const git = analyzeGitHistory(repo.dir);
      const impact = buildImpactReport(deps, git);

      assert.equal(impact.historyQuality.analyzedCommits, 3);
      assert.ok(impact.historyQuality.analyzedCommits < MIN_COMMITS_FOR_RELIABLE_HISTORY);
      assert.equal(impact.historyQuality.isInsufficient, true);
      assert.match(impact.historyQuality.warningMessage ?? "", /Limited Git history/i);

      // Only (a, b) has 2 shared commits; (a, c) and (b, c) have 1.
      assert.equal(impact.hiddenRelationships.length, 1);
      assert.equal(impact.hiddenRelationships[0].fileA, "src/a.ts");
      assert.equal(impact.hiddenRelationships[0].fileB, "src/b.ts");
      assert.equal(impact.hiddenRelationships[0].evidenceStrength, "meaningful");
      assert.equal(impact.historyQuality.weakPairCount, 2);
      assert.equal(impact.rawCoChangePairs.length, 3);

      // Meaningful partner should sort before weak partners.
      const aPartners = impact.fileSummaries["src/a.ts"].coChangePartners;
      assert.equal(aPartners[0].file, "src/b.ts");
      assert.equal(aPartners[0].evidenceStrength, "meaningful");
    } finally {
      repo.cleanup();
    }
  });

  it("reports insufficient history for a valid zero-commit repository", () => {
    const repo = createTempRepo();
    try {
      fs.mkdirSync(path.join(repo.dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(repo.dir, "src", "index.ts"), "export const x = 1;");

      const deps = analyzeDependencies(repo.dir);
      const git = analyzeGitHistory(repo.dir);
      const impact = buildImpactReport(deps, git);

      assert.equal(impact.historyQuality.analyzedCommits, 0);
      assert.equal(impact.historyQuality.isInsufficient, true);
      assert.match(impact.historyQuality.warningMessage ?? "", /0 analyzed non-merge commits/i);
      assert.equal(impact.hiddenRelationships.length, 0);
      assert.equal(impact.rawCoChangePairs.length, 0);
    } finally {
      repo.cleanup();
    }
  });

  it("marks history as sufficient when >=5 commits exist and classifies structural+historical pairs as both", () => {
    const repo = createTempRepo();
    try {
      repo.commitFiles(
        {
          "src/a.ts": `import { b } from "./b"; export const a1 = b + 1;`,
          "src/b.ts": `export const b = 1;`,
        },
        "c1",
      );
      repo.commitFiles(
        {
          "src/a.ts": `import { b } from "./b"; export const a1 = b + 2;`,
          "src/b.ts": `export const b = 2;`,
        },
        "c2",
      );
      repo.commitFiles({ "src/c.ts": "1" }, "c3");
      repo.commitFiles({ "src/c.ts": "2" }, "c4");
      repo.commitFiles({ "src/c.ts": "3" }, "c5");

      const deps = analyzeDependencies(repo.dir);
      const git = analyzeGitHistory(repo.dir);
      const impact = buildImpactReport(deps, git);

      assert.equal(impact.historyQuality.analyzedCommits, 5);
      assert.equal(impact.historyQuality.isInsufficient, false);
      assert.equal(impact.historyQuality.warningMessage, undefined);
      assert.equal(impact.hiddenRelationships.length, 0);
      assert.equal(impact.reinforcedRelationships.length, 1);
      assert.equal(impact.reinforcedRelationships[0].relationshipKind, "both");
      assert.equal(impact.reinforcedRelationships[0].evidenceStrength, "meaningful");
    } finally {
      repo.cleanup();
    }
  });

  it("handles BlastRadius itself cleanly regardless of current commit count", () => {
    const deps = analyzeDependencies(".");
    const git = analyzeGitHistory(".");
    const impact = buildImpactReport(deps, git);

    assert.ok(impact.historyQuality.analyzedCommits >= 1);
    assert.equal(
      impact.historyQuality.isInsufficient,
      impact.historyQuality.analyzedCommits < MIN_COMMITS_FOR_RELIABLE_HISTORY,
    );
    assert.ok(
      impact.hiddenRelationships.every(
        (pair) =>
          pair.sharedCommits >= MIN_SHARED_COMMITS_FOR_MEANINGFUL &&
          pair.evidenceStrength === "meaningful",
      ),
    );
    assert.equal(
      impact.historyQuality.weakPairCount,
      impact.rawCoChangePairs.filter((pair) => pair.evidenceStrength === "weak")
        .length,
    );
  });
});
