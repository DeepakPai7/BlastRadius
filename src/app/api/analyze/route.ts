import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { analyzeDependencies } from "@/engine/analyzeDependencies";
import { analyzeGitHistory } from "@/engine/analyzeGitHistory";
import { buildImpactReport } from "@/impact/impactReport";
import type { GitHistoryAnalysis, GitHistoryOptions } from "@/types/git";
import type {
  AnalyzeRequestPayload,
  BlastRadiusReport,
  GitAnalysisStatus,
  RepoPreset,
} from "@/types/report";

export const runtime = "nodejs";

const MAX_REPO_PATH_LENGTH = 512;

function getAvailablePresets(): RepoPreset[] {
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

export async function GET() {
  return NextResponse.json({
    presets: getAvailablePresets(),
    cwd: process.cwd(),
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

  if (!body || typeof body.repoPath !== "string") {
    return NextResponse.json(
      { error: "Missing required field: repoPath." },
      { status: 400 },
    );
  }

  const maxCommits = clampInteger(body.maxCommits, 500, 1, 2000);
  const maxFilesPerCommit = clampInteger(body.maxFilesPerCommit, 20, 2, 200);
  const minSharedCommits = clampInteger(body.minSharedCommits, 1, 1, 50);

  if (
    maxCommits === null ||
    maxFilesPerCommit === null ||
    minSharedCommits === null
  ) {
    return NextResponse.json(
      {
        error:
          "Invalid Git filter options. Use maxCommits (1-2000), maxFilesPerCommit (2-200), and minSharedCommits (1-50).",
      },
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
