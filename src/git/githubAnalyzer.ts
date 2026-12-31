import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  GitCommitRecord,
  GitHistoryAnalysis,
  GitHistoryOptions,
} from "../types/git";
import {
  computeCoChangePairs,
  DEFAULT_GIT_HISTORY_OPTIONS,
} from "./gitHistoryAnalyzer";
import { parseGitHubUrl, type ParsedGitHubRepo } from "./githubUrl";
import { extractGitHubTarball } from "./tarExtractor";

const GITHUB_API_BASE = "https://api.github.com";

export const GITHUB_LIMITS = {
  maxRepoSizeKb: 50_000,
  maxArchiveBytes: 25 * 1024 * 1024,
  defaultCommits: 30,
  maxUnauthenticatedCommits: 40,
  maxAuthenticatedCommits: 100,
  commitDetailConcurrency: 5,
  totalDeadlineMs: 45_000,
  requestTimeoutMs: 15_000,
} as const;

export interface GitHubRateLimitInfo {
  remaining: number | null;
  limit: number | null;
  resetAt: string | null;
}

export interface GitHubRepoMetadata {
  owner: string;
  repo: string;
  url: string;
  defaultBranch: string;
  ref: string;
  sizeKb: number;
  isPrivate: boolean;
}

export interface GitHubHistoryResult {
  analysis: GitHistoryAnalysis;
  rateLimit: GitHubRateLimitInfo;
  requestsMade: number;
  truncatedByRateLimit: boolean;
  truncatedByDeadline: boolean;
}

export class GitHubAnalysisError extends Error {
  readonly statusCode: number;
  readonly rateLimit?: GitHubRateLimitInfo;

  constructor(
    message: string,
    statusCode: number,
    rateLimit?: GitHubRateLimitInfo,
  ) {
    super(message);
    this.name = "GitHubAnalysisError";
    this.statusCode = statusCode;
    this.rateLimit = rateLimit;
  }
}

type FetchLike = typeof fetch;

interface GitHubRequestContext {
  token?: string;
  fetchImpl: FetchLike;
  deadlineAt: number;
  requestsMade: number;
  lastRateLimit: GitHubRateLimitInfo;
}

function parseRateLimit(headers: Headers): GitHubRateLimitInfo {
  const remainingRaw = headers.get("x-ratelimit-remaining");
  const limitRaw = headers.get("x-ratelimit-limit");
  const resetRaw = headers.get("x-ratelimit-reset");

  const remaining =
    remainingRaw !== null && /^\d+$/.test(remainingRaw)
      ? Number(remainingRaw)
      : null;
  const limit =
    limitRaw !== null && /^\d+$/.test(limitRaw) ? Number(limitRaw) : null;
  const resetAt =
    resetRaw !== null && /^\d+$/.test(resetRaw)
      ? new Date(Number(resetRaw) * 1000).toISOString()
      : null;

  return { remaining, limit, resetAt };
}

function formatResetHint(rateLimit: GitHubRateLimitInfo): string {
  if (!rateLimit.resetAt) {
    return "Please wait and try again later, or configure a server-side GITHUB_TOKEN.";
  }
  const resetTime = new Date(rateLimit.resetAt);
  const diffMin = Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 60_000));
  return `Quota resets in about ${diffMin} minute${diffMin === 1 ? "" : "s"} (or configure a server-side GITHUB_TOKEN for higher limits).`;
}

function buildHeaders(token?: string, accept = "application/vnd.github+json"): HeadersInit {
  const headers: Record<string, string> = {
    Accept: accept,
    "User-Agent": "BlastRadius-Analyzer",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function getTimeoutSignal(deadlineAt: number): AbortSignal {
  const remainingMs = deadlineAt - Date.now();
  if (remainingMs <= 0) {
    throw new GitHubAnalysisError(
      "GitHub analysis timed out before finishing. Try analyzing fewer commits.",
      504,
    );
  }
  return AbortSignal.timeout(Math.min(GITHUB_LIMITS.requestTimeoutMs, remainingMs));
}

async function githubRequest(
  ctx: GitHubRequestContext,
  url: string,
  accept = "application/vnd.github+json",
): Promise<Response> {
  ctx.requestsMade += 1;
  let response: Response;
  try {
    response = await ctx.fetchImpl(url, {
      method: "GET",
      headers: buildHeaders(ctx.token, accept),
      redirect: "follow",
      signal: getTimeoutSignal(ctx.deadlineAt),
    });
  } catch (error) {
    if (error instanceof GitHubAnalysisError) {
      throw error;
    }
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new GitHubAnalysisError(
        "Request to GitHub timed out. Please retry or lower the commit limit.",
        504,
      );
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new GitHubAnalysisError(`Failed to reach GitHub: ${reason}`, 502);
  }

  const rateLimit = parseRateLimit(response.headers);
  if (rateLimit.limit !== null || rateLimit.remaining !== null) {
    ctx.lastRateLimit = rateLimit;
  }

  if (response.ok) {
    return response;
  }

  if (response.status === 401) {
    throw new GitHubAnalysisError(
      "GitHub authentication failed. Check the server-side GITHUB_TOKEN environment variable.",
      401,
      rateLimit,
    );
  }

  if (
    response.status === 429 ||
    (response.status === 403 && rateLimit.remaining === 0)
  ) {
    throw new GitHubAnalysisError(
      `GitHub API rate limit exceeded. ${formatResetHint(rateLimit)}`,
      429,
      rateLimit,
    );
  }

  if (response.status === 403) {
    throw new GitHubAnalysisError(
      "Access to this GitHub repository was denied (it may be private or rate-limited).",
      403,
      rateLimit,
    );
  }

  if (response.status === 404) {
    throw new GitHubAnalysisError(
      "Repository or branch not found. Private repositories require a server-side GITHUB_TOKEN.",
      404,
      rateLimit,
    );
  }

  if (response.status === 409) {
    // GitHub returns 409 Conflict when listing commits on an empty repository.
    throw new GitHubAnalysisError("This GitHub repository has no commits yet.", 409, rateLimit);
  }

  throw new GitHubAnalysisError(
    `GitHub API returned HTTP ${response.status}.`,
    502,
    rateLimit,
  );
}

async function readResponseWithSizeLimit(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader && /^\d+$/.test(contentLengthHeader)) {
    const expected = Number(contentLengthHeader);
    if (expected > maxBytes) {
      throw new GitHubAnalysisError(
        `Repository archive is too large (${Math.round(expected / (1024 * 1024))} MB; limit is ${Math.round(maxBytes / (1024 * 1024))} MB).`,
        413,
      );
    }
  }

  if (!response.body) {
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
      throw new GitHubAnalysisError(
        `Repository archive exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB download limit.`,
        413,
      );
    }
    return Buffer.from(arrayBuffer);
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new GitHubAnalysisError(
        `Repository archive exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB download limit.`,
        413,
      );
    }
    chunks.push(Buffer.from(value));
  }

  return Buffer.concat(chunks, total);
}

export interface FetchGitHubRepoParams {
  parsed: ParsedGitHubRepo;
  token?: string;
  fetchImpl?: FetchLike;
  deadlineAt?: number;
}

interface GitHubRepoApiResponse {
  private: boolean;
  default_branch: string;
  size: number;
  html_url: string;
}

export async function fetchGitHubRepoMetadata(
  params: FetchGitHubRepoParams,
): Promise<{ metadata: GitHubRepoMetadata; ctx: GitHubRequestContext }> {
  const ctx: GitHubRequestContext = {
    token: params.token,
    fetchImpl: params.fetchImpl ?? fetch,
    deadlineAt: params.deadlineAt ?? Date.now() + GITHUB_LIMITS.totalDeadlineMs,
    requestsMade: 0,
    lastRateLimit: { remaining: null, limit: null, resetAt: null },
  };

  const { owner, repo, ref } = params.parsed;
  const res = await githubRequest(
    ctx,
    `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  );
  const data = (await res.json()) as GitHubRepoApiResponse;

  if (data.private && !params.token) {
    throw new GitHubAnalysisError(
      "This repository is private. Only public repositories can be analyzed without a server-side GITHUB_TOKEN.",
      403,
      ctx.lastRateLimit,
    );
  }

  if (typeof data.size === "number" && data.size > GITHUB_LIMITS.maxRepoSizeKb) {
    throw new GitHubAnalysisError(
      `Repository is too large for serverless analysis (~${Math.round(data.size / 1024)} MB; limit is ${Math.round(GITHUB_LIMITS.maxRepoSizeKb / 1024)} MB).`,
      413,
      ctx.lastRateLimit,
    );
  }

  return {
    metadata: {
      owner,
      repo,
      url: params.parsed.canonicalUrl,
      defaultBranch: data.default_branch || "main",
      ref: ref ?? data.default_branch ?? "main",
      sizeKb: data.size ?? 0,
      isPrivate: Boolean(data.private),
    },
    ctx,
  };
}

export async function downloadAndExtractGitHubRepo(
  metadata: GitHubRepoMetadata,
  ctx: GitHubRequestContext,
): Promise<{ tempDir: string; extractedFiles: number; extractedBytes: number }> {
  const tarballUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(metadata.owner)}/${encodeURIComponent(metadata.repo)}/tarball/${encodeURIComponent(metadata.ref)}`;
  const res = await githubRequest(ctx, tarballUrl, "application/vnd.github+json");
  const gzipBuffer = await readResponseWithSizeLimit(
    res,
    GITHUB_LIMITS.maxArchiveBytes,
  );

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "blastradius-gh-"));
  try {
    const result = extractGitHubTarball(gzipBuffer, tempDir);
    return { tempDir, ...result };
  } catch (error) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    const message = error instanceof Error ? error.message : String(error);
    if (/limit|size/i.test(message)) {
      throw new GitHubAnalysisError(message, 413, ctx.lastRateLimit);
    }
    throw new GitHubAnalysisError(message, 502, ctx.lastRateLimit);
  }
}

interface GitHubCommitListItem {
  sha: string;
  parents?: Array<{ sha: string }>;
  commit?: {
    message?: string;
    author?: { date?: string };
    committer?: { date?: string };
  };
}

interface GitHubCommitDetailResponse {
  sha: string;
  commit?: {
    message?: string;
    author?: { date?: string };
    committer?: { date?: string };
  };
  files?: Array<{ filename: string }>;
}

function getCommitSubject(message: string | undefined): string {
  if (!message) {
    return "";
  }
  return message.split(/\r?\n/, 1)[0]?.trim() ?? "";
}

export async function fetchGitHubCommitHistory(
  metadata: GitHubRepoMetadata,
  ctx: GitHubRequestContext,
  options: GitHistoryOptions = {},
): Promise<GitHubHistoryResult> {
  const maxAllowed = ctx.token
    ? GITHUB_LIMITS.maxAuthenticatedCommits
    : GITHUB_LIMITS.maxUnauthenticatedCommits;

  const requestedMaxCommits =
    options.maxCommits ?? GITHUB_LIMITS.defaultCommits;
  const maxCommits = Math.min(Math.max(1, Math.trunc(requestedMaxCommits)), maxAllowed);

  const resolvedOptions: Required<GitHistoryOptions> = {
    maxCommits,
    maxFilesPerCommit:
      options.maxFilesPerCommit ?? DEFAULT_GIT_HISTORY_OPTIONS.maxFilesPerCommit,
    minSharedCommits:
      options.minSharedCommits ?? DEFAULT_GIT_HISTORY_OPTIONS.minSharedCommits,
    maxSampleCommitsPerPair:
      options.maxSampleCommitsPerPair ??
      DEFAULT_GIT_HISTORY_OPTIONS.maxSampleCommitsPerPair,
  };

  let listItems: GitHubCommitListItem[] = [];
  const perPage = 100;
  let page = 1;
  const nonMergeShas: string[] = [];

  try {
    while (nonMergeShas.length < maxCommits && page <= 3) {
      const listUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(metadata.owner)}/${encodeURIComponent(metadata.repo)}/commits?sha=${encodeURIComponent(metadata.ref)}&per_page=${perPage}&page=${page}`;
      const res = await githubRequest(ctx, listUrl);
      listItems = (await res.json()) as GitHubCommitListItem[];
      if (!Array.isArray(listItems) || listItems.length === 0) {
        break;
      }

      for (const item of listItems) {
        // Exclude merge commits (commits with more than 1 parent).
        if ((item.parents?.length ?? 0) > 1) {
          continue;
        }
        nonMergeShas.push(item.sha);
        if (nonMergeShas.length >= maxCommits) {
          break;
        }
      }

      if (listItems.length < perPage) {
        break;
      }
      page += 1;
    }
  } catch (error) {
    if (error instanceof GitHubAnalysisError && error.statusCode === 409) {
      const empty = computeCoChangePairs([], resolvedOptions);
      return {
        analysis: {
          repoPath: metadata.url,
          options: resolvedOptions,
          ...empty,
          summary: {
            totalCommitsScanned: 0,
            analyzedCommits: 0,
            skippedLargeCommits: 0,
            uniqueFiles: 0,
            totalPairs: 0,
          },
        },
        rateLimit: ctx.lastRateLimit,
        requestsMade: ctx.requestsMade,
        truncatedByRateLimit: false,
        truncatedByDeadline: false,
      };
    }
    throw error;
  }

  const commits: GitCommitRecord[] = [];
  let truncatedByRateLimit = false;
  let truncatedByDeadline = false;

  // Fetch commit details in small parallel batches.
  for (
    let i = 0;
    i < nonMergeShas.length;
    i += GITHUB_LIMITS.commitDetailConcurrency
  ) {
    if (Date.now() + 2000 >= ctx.deadlineAt) {
      truncatedByDeadline = true;
      break;
    }
    if (ctx.lastRateLimit.remaining !== null && ctx.lastRateLimit.remaining <= 1) {
      truncatedByRateLimit = true;
      break;
    }

    const batch = nonMergeShas.slice(i, i + GITHUB_LIMITS.commitDetailConcurrency);
    const results = await Promise.allSettled(
      batch.map(async (sha): Promise<GitCommitRecord> => {
        const detailUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(metadata.owner)}/${encodeURIComponent(metadata.repo)}/commits/${encodeURIComponent(sha)}`;
        const res = await githubRequest(ctx, detailUrl);
        const detail = (await res.json()) as GitHubCommitDetailResponse;
        const files = [
          ...new Set(
            (detail.files ?? [])
              .map((f) => f.filename.replace(/\\/g, "/"))
              .filter(Boolean),
          ),
        ].sort((a, b) => a.localeCompare(b));

        return {
          hash: detail.sha,
          date:
            detail.commit?.author?.date ??
            detail.commit?.committer?.date ??
            "",
          subject: getCommitSubject(detail.commit?.message),
          files,
        };
      }),
    );

    for (const outcome of results) {
      if (outcome.status === "fulfilled") {
        commits.push(outcome.value);
      } else if (
        outcome.reason instanceof GitHubAnalysisError &&
        (outcome.reason.statusCode === 429 || outcome.reason.statusCode === 403)
      ) {
        truncatedByRateLimit = true;
      } else if (
        outcome.reason instanceof GitHubAnalysisError &&
        outcome.reason.statusCode === 504
      ) {
        truncatedByDeadline = true;
      }
    }

    if (truncatedByRateLimit || truncatedByDeadline) {
      break;
    }
  }

  // If we hit a rate limit before fetching a single commit detail, surface the error clearly.
  if (commits.length === 0 && nonMergeShas.length > 0 && truncatedByRateLimit) {
    throw new GitHubAnalysisError(
      `GitHub API rate limit exceeded while reading commits. ${formatResetHint(ctx.lastRateLimit)}`,
      429,
      ctx.lastRateLimit,
    );
  }

  const { fileCommitCounts, pairs, analyzedCommits, skippedLargeCommits } =
    computeCoChangePairs(commits, resolvedOptions);

  return {
    analysis: {
      repoPath: metadata.url,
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
    },
    rateLimit: ctx.lastRateLimit,
    requestsMade: ctx.requestsMade,
    truncatedByRateLimit,
    truncatedByDeadline,
  };
}

export function parseAndValidateGitHubUrl(rawUrl: string): ParsedGitHubRepo {
  const parsed = parseGitHubUrl(rawUrl);
  if (!parsed) {
    throw new GitHubAnalysisError(
      "Please enter a valid public GitHub repository URL (e.g., https://github.com/owner/repository).",
      400,
    );
  }
  return parsed;
}
