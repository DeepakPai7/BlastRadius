import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { analyzeDependencies } from "@/engine/analyzeDependencies";
import { analyzeGitHistory } from "@/engine/analyzeGitHistory";
import {
  downloadAndExtractGitHubRepo,
  fetchGitHubCommitHistory,
  fetchGitHubRepoMetadata,
  GITHUB_LIMITS,
  GitHubAnalysisError,
  parseAndValidateGitHubUrl,
} from "@/git/githubAnalyzer";
import { isGitHubUrlLike } from "@/git/githubUrl";
import { buildImpactReport } from "@/impact/impactReport";
import type { GitHistoryAnalysis, GitHistoryOptions } from "@/types/git";
import type {
  AnalyzeRequestPayload,
  BlastRadiusReport,
  GitAnalysisStatus,
  RepoPreset,
} from "@/types/report";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_REPO_PATH_LENGTH = 512;

function isLocalAnalysisEnabled(): boolean {
  if (process.env.BLASTRADIUS_ALLOW_LOCAL === "true") {
    return true;
  }
  return process.env.VERCEL !== "1";
}

function getAvailablePresets(): RepoPreset[] {
  if (!isLocalAnalysisEnabled()) {
    return [];
  }

  const cwd = process.cwd();
  const candidates: RepoPreset[] = [
    {
      id: "blastradius-self",
      label: "BlastRadius (this repo)",
      path: cwd,
      description: "Analyze this repository's source files and Git history.",
    },
    {
      id: "sample-project",
      label: "Sample Fixture Project",
      path: path.join(cwd, "tests", "fixtures", "sample-project"),
      description:
        "Small JS/TS/TSX fixture showcasing barrels, dynamic imports, and a cycle.",
    },
    {
      id: "blastradius-src",
      label: "BlastRadius src/",
      path: path.join(cwd, "src"),
      description: "Inspect only BlastRadius application and engine source modules.",
    },
  ];

  return candidates.filter((preset) => {
    try {
      return fs.statSync(preset.path).isDirectory();
    } catch {
      return false;
    }
  });
}

function clampInteger(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number | null {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.trunc(value);
  if (rounded < min || rounded > max) {
    return null;
  }
  return rounded;
}

function isWithinDirectory(targetPath: string, allowedRoot: string): boolean {
  const rel = path.relative(allowedRoot, targetPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function resolveAndValidateTargetPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error("Please enter a repository directory path.");
  }
  if (trimmed.length > MAX_REPO_PATH_LENGTH || trimmed.includes("\0")) {
    throw new Error("Invalid repository path.");
  }

  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(process.cwd(), trimmed);

  let realTarget: string;
  try {
    realTarget = fs.realpathSync(candidate);
  } catch {
    throw new Error(`Directory not found or not accessible: "${trimmed}".`);
  }

  let stats: fs.Stats;
  try {
    stats = fs.statSync(realTarget);
  } catch {
    throw new Error(`Cannot inspect path: "${trimmed}".`);
  }

  if (!stats.isDirectory()) {
    throw new Error(`Target path is not a directory: "${trimmed}".`);
  }

  const allowedRootEnv = process.env.BLASTRADIUS_ALLOWED_ROOT?.trim();
  if (allowedRootEnv) {
    const allowedRoot = fs.realpathSync(path.resolve(allowedRootEnv));
    if (!isWithinDirectory(realTarget, allowedRoot)) {
      throw new Error(
        `Access denied: target path must be inside "${allowedRoot}".`,
      );
    }
  }

  return realTarget;
}

function getGitHubToken(): string | undefined {
  const raw = process.env.GITHUB_TOKEN?.trim();
  return raw ? raw : undefined;
}

async function handleGitHubAnalysis(
  rawUrl: string,
  maxCommits: number,
  maxFilesPerCommit: number,
  minSharedCommits: number,
): Promise<Response> {
  const token = getGitHubToken();
  const parsed = parseAndValidateGitHubUrl(rawUrl);
  const { metadata, ctx } = await fetchGitHubRepoMetadata({ parsed, token });

  const { tempDir } = await downloadAndExtractGitHubRepo(metadata, ctx);
  try {
    const rawDeps = analyzeDependencies(tempDir);
    // Replace internal server temp directory path with the canonical GitHub URL.
    const dependencies = {
      ...rawDeps,
      rootDir: metadata.url,
    };

    const gitOptions: GitHistoryOptions = {
      maxCommits,
      maxFilesPerCommit,
      minSharedCommits,
    };

    let git: GitHistoryAnalysis | null = null;
    let gitStatus: GitAnalysisStatus = { available: true };
    let rateLimit = ctx.lastRateLimit;

    try {
      const historyResult = await fetchGitHubCommitHistory(
        metadata,
        ctx,
        gitOptions,
      );
      git = historyResult.analysis;
      rateLimit = historyResult.rateLimit;

      const notices: string[] = [];
      if (historyResult.truncatedByRateLimit) {
        notices.push(
          "Commit history was stopped early to stay within the GitHub API rate limit.",
        );
      }
      if (historyResult.truncatedByDeadline) {
        notices.push(
          "Commit history was stopped early to stay within the server execution time limit.",
        );
      }
      if (notices.length > 0) {
        gitStatus = { available: true, notice: notices.join(" ") };
      }
    } catch (error) {
      if (error instanceof GitHubAnalysisError) {
        gitStatus = { available: false, reason: error.message };
        if (error.rateLimit) {
          rateLimit = error.rateLimit;
        }
      } else {
        gitStatus = {
          available: false,
          reason:
            error instanceof Error
              ? error.message
              : "GitHub commit history analysis failed.",
        };
      }
    }

    const impact = buildImpactReport(dependencies, git);

    const report: BlastRadiusReport = {
      analyzedAt: new Date().toISOString(),
      source: "github",
      repoPath: metadata.url,
      repository: {
        owner: metadata.owner,
        repo: metadata.repo,
        url: metadata.url,
        defaultBranch: metadata.defaultBranch,
        ref: metadata.ref,
        sizeKb: metadata.sizeKb,
      },
      githubRateLimit: rateLimit,
      gitStatus,
      dependencies,
      git,
      impact,
    };

    return NextResponse.json(report);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function GET() {
  const localEnabled = isLocalAnalysisEnabled();
  const hasGitHubToken = Boolean(getGitHubToken());

  return NextResponse.json({
    mode: {
      githubEnabled: true,
      localEnabled,
      hasGitHubToken,
    },
    limits: {
      defaultGitHubCommits: GITHUB_LIMITS.defaultCommits,
      maxGitHubCommits: hasGitHubToken
        ? GITHUB_LIMITS.maxAuthenticatedCommits
        : GITHUB_LIMITS.maxUnauthenticatedCommits,
      maxRepoSizeMb: Math.round(GITHUB_LIMITS.maxRepoSizeKb / 1024),
    },
    presets: getAvailablePresets(),
    cwd: localEnabled ? process.cwd() : null,
    restrictedRoot: Boolean(process.env.BLASTRADIUS_ALLOWED_ROOT?.trim()),
  });
}

export async function POST(request: Request) {
  let body: Partial<AnalyzeRequestPayload>;
  try {
    body = (await request.json()) as Partial<AnalyzeRequestPayload>;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 },
    );
  }

  const inferredGitHub =
    body.source === "github" ||
    typeof body.githubUrl === "string" ||
    (typeof body.repoPath === "string" && isGitHubUrlLike(body.repoPath));

  const maxFilesPerCommit = clampInteger(body.maxFilesPerCommit, 20, 2, 200);
  const minSharedCommits = clampInteger(body.minSharedCommits, 1, 1, 50);

  if (maxFilesPerCommit === null || minSharedCommits === null) {
    return NextResponse.json(
      {
        error:
          "Invalid Git filter options. Use maxFilesPerCommit (2-200) and minSharedCommits (1-50).",
      },
      { status: 400 },
    );
  }

  if (inferredGitHub) {
    const rawUrl =
      typeof body.githubUrl === "string"
        ? body.githubUrl
        : typeof body.repoPath === "string"
          ? body.repoPath
          : "";

    const hasToken = Boolean(getGitHubToken());
    const maxGitHubAllowed = hasToken
      ? GITHUB_LIMITS.maxAuthenticatedCommits
      : GITHUB_LIMITS.maxUnauthenticatedCommits;
    const maxCommits = clampInteger(
      body.maxCommits,
      GITHUB_LIMITS.defaultCommits,
      1,
      maxGitHubAllowed,
    );

    if (maxCommits === null) {
      return NextResponse.json(
        {
          error: `Invalid commit limit for GitHub analysis. Use maxCommits between 1 and ${maxGitHubAllowed}.`,
        },
        { status: 400 },
      );
    }

    try {
      return await handleGitHubAnalysis(
        rawUrl,
        maxCommits,
        maxFilesPerCommit,
        minSharedCommits,
      );
    } catch (error) {
      if (error instanceof GitHubAnalysisError) {
        return NextResponse.json(
          { error: error.message },
          { status: error.statusCode },
        );
      }
      const message =
        error instanceof Error ? error.message : "GitHub analysis failed unexpectedly.";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  // Local filesystem workflow (available in local dev; disabled on Vercel by default).
  if (!isLocalAnalysisEnabled()) {
    return NextResponse.json(
      {
        error:
          "Local filesystem analysis is disabled in this hosted deployment. Please enter a public GitHub repository URL.",
      },
      { status: 400 },
    );
  }

  if (typeof body.repoPath !== "string") {
    return NextResponse.json(
      { error: "Missing required field: githubUrl or repoPath." },
      { status: 400 },
    );
  }

  const maxCommits = clampInteger(body.maxCommits, 500, 1, 2000);
  if (maxCommits === null) {
    return NextResponse.json(
      { error: "Invalid Git filter option. Use maxCommits (1-2000)." },
      { status: 400 },
    );
  }

  let repoPath: string;
  try {
    repoPath = resolveAndValidateTargetPath(body.repoPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid path.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  try {
    const dependencies = analyzeDependencies(repoPath);

    const gitOptions: GitHistoryOptions = {
      maxCommits,
      maxFilesPerCommit,
      minSharedCommits,
    };

    let git: GitHistoryAnalysis | null = null;
    let gitStatus: GitAnalysisStatus = { available: true };

    try {
      git = analyzeGitHistory(repoPath, gitOptions);
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : "Git history analysis is unavailable for this directory.";
      gitStatus = { available: false, reason };
    }

    const impact = buildImpactReport(dependencies, git);

    const report: BlastRadiusReport = {
      analyzedAt: new Date().toISOString(),
      source: "local",
      repoPath,
      gitStatus,
      dependencies,
      git,
      impact,
    };

    return NextResponse.json(report);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Analysis failed unexpectedly.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
