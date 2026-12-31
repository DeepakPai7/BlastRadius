export interface GitCommitSummary {
  hash: string;
  date: string;
  subject: string;
}

export interface GitCommitRecord extends GitCommitSummary {
  files: string[];
}

export interface CoChangePair {
  fileA: string;
  fileB: string;
  sharedCommits: number;
  fileACommits: number;
  fileBCommits: number;
  /** Jaccard co-change frequency: sharedCommits / (fileACommits + fileBCommits - sharedCommits). */
  coChangeFrequency: number;
  /** Share of fileA commits that also changed fileB. */
  fileACommitRatio: number;
  /** Share of fileB commits that also changed fileA. */
  fileBCommitRatio: number;
  /** Up to a few recent commits demonstrating this co-change relationship. */
  sampleCommits: GitCommitSummary[];
}

export interface GitHistorySummary {
  totalCommitsScanned: number;
  analyzedCommits: number;
  skippedLargeCommits: number;
  uniqueFiles: number;
  totalPairs: number;
}

export interface GitHistoryAnalysis {
  repoPath: string;
  options: Required<GitHistoryOptions>;
  fileCommitCounts: Record<string, number>;
  pairs: CoChangePair[];
  summary: GitHistorySummary;
}

export interface GitHistoryOptions {
  /** Maximum number of non-merge commits to inspect (most recent first). Default: 500. */
  maxCommits?: number;
  /** Skip commits touching more than this many unique files. Default: 20. */
  maxFilesPerCommit?: number;
  /** Only return pairs with at least this many shared commits. Default: 1. */
  minSharedCommits?: number;
  /** Maximum number of sample commits retained per pair. Default: 5. */
  maxSampleCommitsPerPair?: number;
}
