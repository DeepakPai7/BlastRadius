import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  CoChangePair,
  GitCommitRecord,
  GitCommitSummary,
  GitHistoryAnalysis,
  GitHistoryOptions,
} from "../types/git";

const RECORD_SEPARATOR = "\x1e";
const FIELD_SEPARATOR = "\x1f";
const MAX_BUFFER_BYTES = 20 * 1024 * 1024;

export const DEFAULT_GIT_HISTORY_OPTIONS: Required<GitHistoryOptions> = {
  maxCommits: 500,
  maxFilesPerCommit: 20,
  minSharedCommits: 1,
  maxSampleCommitsPerPair: 5,
};

function resolveOptions(
  options: GitHistoryOptions = {},
): Required<GitHistoryOptions> {
  const resolved: Required<GitHistoryOptions> = {
    maxCommits: options.maxCommits ?? DEFAULT_GIT_HISTORY_OPTIONS.maxCommits,
    maxFilesPerCommit:
      options.maxFilesPerCommit ??
      DEFAULT_GIT_HISTORY_OPTIONS.maxFilesPerCommit,
    minSharedCommits:
      options.minSharedCommits ?? DEFAULT_GIT_HISTORY_OPTIONS.minSharedCommits,
    maxSampleCommitsPerPair:
      options.maxSampleCommitsPerPair ??
      DEFAULT_GIT_HISTORY_OPTIONS.maxSampleCommitsPerPair,
  };

  if (!Number.isInteger(resolved.maxCommits) || resolved.maxCommits < 1) {
    throw new Error("maxCommits must be a positive integer.");
  }
  if (
    !Number.isInteger(resolved.maxFilesPerCommit) ||
    resolved.maxFilesPerCommit < 2
  ) {
    throw new Error("maxFilesPerCommit must be an integer of at least 2.");
  }
  if (
    !Number.isInteger(resolved.minSharedCommits) ||
    resolved.minSharedCommits < 1
  ) {
    throw new Error("minSharedCommits must be a positive integer.");
  }
  if (
    !Number.isInteger(resolved.maxSampleCommitsPerPair) ||
    resolved.maxSampleCommitsPerPair < 0
  ) {
    throw new Error("maxSampleCommitsPerPair must be a non-negative integer.");
  }

  return resolved;
}

function normalizeGitPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

function roundRatio(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function getExecErrorMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const stderr =
      "stderr" in error && typeof error.stderr === "string"
        ? error.stderr.trim()
        : "";
    if (stderr) {
      return stderr;
    }
    if (error instanceof Error) {
      return error.message;
    }
  }
  return String(error);
}

function runGit(repoDirAbs: string, args: string[]): string {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: repoDirAbs,
    encoding: "utf8",
    maxBuffer: MAX_BUFFER_BYTES,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function validateGitRepository(repoPath: string): string {
  const repoDirAbs = path.resolve(repoPath);

  let stats: fs.Stats;
  try {
    stats = fs.statSync(repoDirAbs);
  } catch (error) {
    throw new Error(
      `Cannot access repository directory "${repoDirAbs}": ${getExecErrorMessage(error)}`,
    );
  }

  if (!stats.isDirectory()) {
    throw new Error(`Target path "${repoDirAbs}" is not a directory.`);
  }

  try {
    const isInside = runGit(repoDirAbs, [
      "rev-parse",
      "--is-inside-work-tree",
    ]).trim();
    if (isInside !== "true") {
      throw new Error(`"${repoDirAbs}" is not a valid Git working tree.`);
    }
  } catch (error) {
    throw new Error(
      `"${repoDirAbs}" is not a valid Git repository: ${getExecErrorMessage(error)}`,
    );
  }

  return repoDirAbs;
}

export function parseGitLogOutput(rawOutput: string): GitCommitRecord[] {
  if (!rawOutput.trim()) {
    return [];
  }

  const commits: GitCommitRecord[] = [];
  const rawRecords = rawOutput.split(RECORD_SEPARATOR);

  for (const rawRecord of rawRecords) {
    const trimmed = rawRecord.trim();
    if (!trimmed) {
      continue;
    }

    const lines = trimmed.split(/\r?\n/);
    const header = lines[0];
    const [hash, date, ...subjectParts] = header.split(FIELD_SEPARATOR);
    if (!hash) {
      continue;
    }

    const fileSet = new Set<string>();
    for (let i = 1; i < lines.length; i++) {
      const fileLine = lines[i].trim();
      if (fileLine) {
        fileSet.add(normalizeGitPath(fileLine));
      }
    }

    commits.push({
      hash: hash.trim(),
      date: (date ?? "").trim(),
      subject: subjectParts.join(FIELD_SEPARATOR).trim(),
      files: [...fileSet].sort((a, b) => a.localeCompare(b)),
    });
  }

  return commits;
}

function fetchNonMergeCommits(
  repoDirAbs: string,
  maxCommits: number,
): GitCommitRecord[] {
  const format = `${RECORD_SEPARATOR}%H${FIELD_SEPARATOR}%aI${FIELD_SEPARATOR}%s`;
  let rawOutput: string;

  try {
    rawOutput = runGit(repoDirAbs, [
      "log",
      "--no-merges",
      `-n`,
      String(maxCommits),
      `--pretty=format:${format}`,
      "--name-only",
    ]);
  } catch (error) {
    const message = getExecErrorMessage(error);
    // Empty repositories with zero commits are valid Git repos with no history yet.
    if (
      /does not have any commits yet/i.test(message) ||
      /your current branch .* does not have any commits yet/i.test(message)
    ) {
      return [];
    }
    throw new Error(`Failed to read Git commit history: ${message}`);
  }

  return parseGitLogOutput(rawOutput);
}

interface PairAccumulator {
  fileA: string;
  fileB: string;
  sharedCommits: number;
  sampleCommits: GitCommitSummary[];
}

export function computeCoChangePairs(
  commits: GitCommitRecord[],
  options: Required<GitHistoryOptions>,
): {
  fileCommitCounts: Record<string, number>;
  pairs: CoChangePair[];
  analyzedCommits: number;
  skippedLargeCommits: number;
} {
  const fileCounts = new Map<string, number>();
  const pairMap = new Map<string, PairAccumulator>();

  let analyzedCommits = 0;
  let skippedLargeCommits = 0;

  for (const commit of commits) {
    if (commit.files.length > options.maxFilesPerCommit) {
      skippedLargeCommits += 1;
      continue;
    }

    analyzedCommits += 1;

    for (const file of commit.files) {
      fileCounts.set(file, (fileCounts.get(file) ?? 0) + 1);
    }

    if (commit.files.length < 2) {
      continue;
    }

    const summary: GitCommitSummary = {
      hash: commit.hash,
      date: commit.date,
      subject: commit.subject,
    };

    for (let i = 0; i < commit.files.length; i++) {
      for (let j = i + 1; j < commit.files.length; j++) {
        const fileA = commit.files[i];
        const fileB = commit.files[j];
        const key = `${fileA}\0${fileB}`;

        let entry = pairMap.get(key);
        if (!entry) {
          entry = { fileA, fileB, sharedCommits: 0, sampleCommits: [] };
          pairMap.set(key, entry);
        }

        entry.sharedCommits += 1;
        if (entry.sampleCommits.length < options.maxSampleCommitsPerPair) {
          entry.sampleCommits.push(summary);
        }
      }
    }
  }

  const pairs: CoChangePair[] = [];
  for (const entry of pairMap.values()) {
    if (entry.sharedCommits < options.minSharedCommits) {
      continue;
    }

    const fileACommits = fileCounts.get(entry.fileA) ?? 0;
    const fileBCommits = fileCounts.get(entry.fileB) ?? 0;
    const union = fileACommits + fileBCommits - entry.sharedCommits;

    pairs.push({
      fileA: entry.fileA,
      fileB: entry.fileB,
      sharedCommits: entry.sharedCommits,
      fileACommits,
      fileBCommits,
      coChangeFrequency: union > 0 ? roundRatio(entry.sharedCommits / union) : 0,
      fileACommitRatio:
        fileACommits > 0 ? roundRatio(entry.sharedCommits / fileACommits) : 0,
      fileBCommitRatio:
        fileBCommits > 0 ? roundRatio(entry.sharedCommits / fileBCommits) : 0,
      sampleCommits: entry.sampleCommits,
    });
  }

  pairs.sort((a, b) => {
    if (b.sharedCommits !== a.sharedCommits) {
      return b.sharedCommits - a.sharedCommits;
    }
    if (b.coChangeFrequency !== a.coChangeFrequency) {
      return b.coChangeFrequency - a.coChangeFrequency;
    }
    const cmpA = a.fileA.localeCompare(b.fileA);
    if (cmpA !== 0) {
      return cmpA;
    }
    return a.fileB.localeCompare(b.fileB);
  });

  const fileCommitCounts: Record<string, number> = {};
  for (const file of [...fileCounts.keys()].sort((a, b) => a.localeCompare(b))) {
    fileCommitCounts[file] = fileCounts.get(file) ?? 0;
  }

  return { fileCommitCounts, pairs, analyzedCommits, skippedLargeCommits };
}

export function analyzeGitHistory(
  repoPath: string,
  options?: GitHistoryOptions,
): GitHistoryAnalysis {
  const resolvedOptions = resolveOptions(options);
  const repoDirAbs = validateGitRepository(repoPath);
  const commits = fetchNonMergeCommits(repoDirAbs, resolvedOptions.maxCommits);

  const { fileCommitCounts, pairs, analyzedCommits, skippedLargeCommits } =
    computeCoChangePairs(commits, resolvedOptions);

  return {
    repoPath: repoDirAbs,
    options: resolvedOptions,
    fileCommitCounts,
    pairs,
    summary: {
      totalCommitsScanned: commits.length,
      analyzedCommits,
      skippedLargeCommits,
      uniqueFiles: Object.keys(fileCommitCounts).length,
      totalPairs: pairs.length,
    },
  };
}

export function formatGitHistoryAnalysis(analysis: GitHistoryAnalysis): string {
  const lines: string[] = [
    `Git History Analysis: ${analysis.repoPath}`,
    `Commits scanned: ${analysis.summary.totalCommitsScanned} | ` +
      `Analyzed: ${analysis.summary.analyzedCommits} | ` +
      `Skipped (large): ${analysis.summary.skippedLargeCommits}`,
    `Unique files: ${analysis.summary.uniqueFiles} | Co-change pairs: ${analysis.summary.totalPairs}`,
    "",
  ];

  if (analysis.pairs.length === 0) {
    lines.push("No co-change pairs matched the current filters.");
    return lines.join("\n");
  }

  for (const pair of analysis.pairs) {
    const freqPct = `${Math.round(pair.coChangeFrequency * 1000) / 10}%`;
    lines.push(`${pair.fileA}  <->  ${pair.fileB}`);
    lines.push(
      `  shared: ${pair.sharedCommits} | frequency: ${freqPct} ` +
        `(${pair.fileACommits} / ${pair.fileBCommits} commits)`,
    );
    if (pair.sampleCommits.length > 0) {
      const preview = pair.sampleCommits
        .slice(0, 3)
        .map((c) => `${c.hash.slice(0, 7)} "${c.subject}"`)
        .join(", ");
      lines.push(`  evidence: ${preview}`);
    }
  }

  return lines.join("\n");
}
