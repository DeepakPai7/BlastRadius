"use client";

import { useEffect, useState } from "react";
import { parseGitHubUrl } from "@/git/githubUrl";
import type {
  AnalyzeSource,
  BlastRadiusReport,
  RepoPreset,
} from "@/types/report";
import { CoChangeTable } from "./CoChangeTable";
import { CyclesAndIssuesPanel } from "./CyclesAndIssuesPanel";
import { FileExplorer } from "./FileExplorer";
import { MetricCard } from "./MetricCard";

type ActiveTab = "explorer" | "cochanges" | "issues";

interface AnalyzeConfigResponse {
  mode?: {
    githubEnabled: boolean;
    localEnabled: boolean;
    hasGitHubToken: boolean;
  };
  limits?: {
    defaultGitHubCommits: number;
    maxGitHubCommits: number;
    maxRepoSizeMb: number;
  };
  presets: RepoPreset[];
  cwd: string | null;
}

export function BlastRadiusDashboard() {
  const [source, setSource] = useState<AnalyzeSource>("github");
  const [localEnabled, setLocalEnabled] = useState(false);
  const [maxGitHubCommits, setMaxGitHubCommits] = useState(40);
  const [maxRepoSizeMb, setMaxRepoSizeMb] = useState(49);
  const [hasGitHubToken, setHasGitHubToken] = useState(false);

  const [presets, setPresets] = useState<RepoPreset[]>([]);
  const [githubUrl, setGithubUrl] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [maxCommits, setMaxCommits] = useState("30");
  const [maxFilesPerCommit, setMaxFilesPerCommit] = useState("20");
  const [minSharedCommits, setMinSharedCommits] = useState("1");
  const [showFilters, setShowFilters] = useState(false);

  const [report, setReport] = useState<BlastRadiusReport | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("explorer");
  const [coChangeInitialFilter, setCoChangeInitialFilter] = useState<
    "hidden" | "raw"
  >("hidden");
  const [coChangeViewVersion, setCoChangeViewVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/analyze")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AnalyzeConfigResponse | null) => {
        if (!active || !data) {
          return;
        }
        const canUseLocal = Boolean(data.mode?.localEnabled);
        setLocalEnabled(canUseLocal);
        setHasGitHubToken(Boolean(data.mode?.hasGitHubToken));
        if (data.limits) {
          setMaxGitHubCommits(data.limits.maxGitHubCommits);
          setMaxRepoSizeMb(data.limits.maxRepoSizeMb);
          setMaxCommits(String(data.limits.defaultGitHubCommits));
        }
        setPresets(data.presets ?? []);
        if (data.presets?.length > 0) {
          setRepoPath((current) => current || data.presets[0].path);
        }
      })
      .catch(() => {
        // Keep GitHub URL input usable even if metadata fetch fails.
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSourceSwitch = (nextSource: AnalyzeSource) => {
    setSource(nextSource);
    setError(null);
    if (nextSource === "github") {
      const parsed = Number(maxCommits);
      if (!Number.isFinite(parsed) || parsed > maxGitHubCommits) {
        setMaxCommits(String(Math.min(30, maxGitHubCommits)));
      }
    } else if (maxCommits === "30") {
      setMaxCommits("500");
    }
  };

  const runAnalysis = async (options?: {
    overrideSource?: AnalyzeSource;
    overridePath?: string;
    overrideUrl?: string;
  }) => {
    const activeSource = options?.overrideSource ?? source;

    if (activeSource === "github") {
      const targetUrl = (options?.overrideUrl ?? githubUrl).trim();
      const parsed = parseGitHubUrl(targetUrl);
      if (!parsed) {
        setReport(null);
        setSelectedFile(null);
        setError(
          "Please enter a valid public GitHub repository URL (e.g., https://github.com/owner/repository).",
        );
        return;
      }
    } else {
      const targetPath = (options?.overridePath ?? repoPath).trim();
      if (!targetPath) {
        setReport(null);
        setSelectedFile(null);
        setError("Please enter a local repository or project directory path.");
        return;
      }
    }

    setLoading(true);
    setError(null);

    try {
      const body =
        activeSource === "github"
          ? {
              source: "github" as const,
              githubUrl: (options?.overrideUrl ?? githubUrl).trim(),
              maxCommits: Number(maxCommits),
              maxFilesPerCommit: Number(maxFilesPerCommit),
              minSharedCommits: Number(minSharedCommits),
            }
          : {
              source: "local" as const,
              repoPath: (options?.overridePath ?? repoPath).trim(),
              maxCommits: Number(maxCommits),
              maxFilesPerCommit: Number(maxFilesPerCommit),
              minSharedCommits: Number(minSharedCommits),
            };

      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const payload = (await response.json()) as
        | BlastRadiusReport
        | { error?: string };

      if (!response.ok) {
        const message =
          "error" in payload && payload.error
            ? payload.error
            : `Analysis failed (HTTP ${response.status}).`;
        setReport(null);
        setSelectedFile(null);
        setError(message);
        return;
      }

      const nextReport = payload as BlastRadiusReport;
      setReport(nextReport);
      if (nextReport.source === "github") {
        setGithubUrl(nextReport.repoPath);
      } else {
        setRepoPath(nextReport.repoPath);
      }
      setSelectedFile(nextReport.dependencies.files[0] ?? null);
      setCoChangeInitialFilter("hidden");
      setCoChangeViewVersion((v) => v + 1);
    } catch (err) {
      setReport(null);
      setSelectedFile(null);
      setError(
        err instanceof Error
          ? err.message
          : "Network error while contacting /api/analyze.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSelectFileAndOpenExplorer = (file: string) => {
    setSelectedFile(file);
    setActiveTab("explorer");
  };

  const depSummary = report?.dependencies.summary;
  const gitSummary = report?.git?.summary;
  const historyQuality = report?.impact.historyQuality;
  const meaningfulCoChangePairs = historyQuality
    ? historyQuality.meaningfulHiddenCount +
      historyQuality.meaningfulReinforcedCount
    : 0;
  const hiddenCount = historyQuality?.meaningfulHiddenCount ?? 0;
  const weakPairCount = historyQuality?.weakPairCount ?? 0;
  const maxCommitsUpperBound =
    source === "github" ? maxGitHubCommits : 2000;

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      {/* Subtle top glow */}
      <div className="pointer-events-none fixed inset-x-0 top-0 h-64 bg-gradient-to-b from-indigo-950/35 via-violet-950/15 to-transparent" />

      <div className="relative mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Header */}
        <header className="mb-8 flex flex-col gap-4 border-b border-zinc-800/80 pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="3" />
                  <circle cx="12" cy="12" r="7" strokeOpacity="0.6" />
                  <circle cx="12" cy="12" r="10.5" strokeOpacity="0.3" />
                </svg>
              </span>
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">
                BlastRadius
              </h1>
              <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-violet-300">
                MVP
              </span>
            </div>
            <p className="max-w-2xl text-sm text-zinc-400">
              Analyze JS/TS source dependencies alongside Git commit history to
              map blast radius and uncover hidden co-change coupling.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-indigo-400" />
              Structural (imports)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              Historical (hidden)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-violet-400" />
              Both
            </span>
          </div>
        </header>

        {/* Repository selection & run bar */}
        <section className="mb-8 rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 backdrop-blur-sm sm:p-5">
          {localEnabled ? (
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-medium text-zinc-500">
                Source:
              </span>
              <button
                type="button"
                onClick={() => handleSourceSwitch("github")}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  source === "github"
                    ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                    : "border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                GitHub URL
              </button>
              <button
                type="button"
                onClick={() => handleSourceSwitch("local")}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  source === "local"
                    ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                    : "border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                Local Path (Dev)
              </button>
            </div>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAnalysis();
            }}
            className="flex flex-col gap-3 md:flex-row md:items-end"
          >
            {source === "github" ? (
              <div className="flex-1 space-y-1.5">
                <label
                  htmlFor="github-url"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Public GitHub Repository URL
                </label>
                <input
                  id="github-url"
                  type="url"
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                  placeholder="https://github.com/owner/repository"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-indigo-500/70 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              </div>
            ) : (
              <div className="flex-1 space-y-1.5">
                <label
                  htmlFor="repo-path"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Local Repository / Project Path
                </label>
                <input
                  id="repo-path"
                  type="text"
                  value={repoPath}
                  onChange={(e) => setRepoPath(e.target.value)}
                  placeholder="e.g. C:\path\to\project or tests/fixtures/sample-project"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-indigo-500/70 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowFilters((prev) => !prev)}
                className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
              >
                {showFilters ? "Hide Filters" : "Git Filters"}
              </button>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-950/50 transition-all hover:from-indigo-500 hover:to-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                    Analyzing…
                  </>
                ) : (
                  "Analyze Repository"
                )}
              </button>
            </div>
          </form>

          {/* Local presets only shown in Local Path mode */}
          {source === "local" && localEnabled && presets.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-zinc-500">
                Quick select:
              </span>
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.description}
                  onClick={() => {
                    setRepoPath(preset.path);
                    void runAnalysis({
                      overrideSource: "local",
                      overridePath: preset.path,
                    });
                  }}
                  disabled={loading}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/80 px-2.5 py-1 text-xs text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200 disabled:opacity-50"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          ) : null}

          {/* Optional Git filter controls */}
          {showFilters ? (
            <div className="mt-4 grid grid-cols-1 gap-3 border-t border-zinc-800/80 pt-4 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">
                  Max commits (1–{maxCommitsUpperBound})
                </span>
                <input
                  type="number"
                  min={1}
                  max={maxCommitsUpperBound}
                  value={maxCommits}
                  onChange={(e) => setMaxCommits(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-indigo-500/70 focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">
                  Max files/commit (skip large commits)
                </span>
                <input
                  type="number"
                  min={2}
                  max={200}
                  value={maxFilesPerCommit}
                  onChange={(e) => setMaxFilesPerCommit(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-indigo-500/70 focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">
                  Min shared commits
                </span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={minSharedCommits}
                  onChange={(e) => setMinSharedCommits(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-indigo-500/70 focus:outline-none"
                />
              </label>
            </div>
          ) : null}

          <p className="mt-3 text-[11px] text-zinc-500">
            {source === "github" ? (
              <>
                Downloads the repository archive server-side (up to{" "}
                {maxRepoSizeMb} MB), extracts JS/TS files into temporary storage
                cleaned up after analysis, and reads up to{" "}
                {maxGitHubCommits} recent non-merge commits via the GitHub REST
                API
                {hasGitHubToken
                  ? " (server token configured)."
                  : " (unauthenticated quota — set GITHUB_TOKEN on the server for higher limits)."}
              </>
            ) : (
              <>
                All filesystem scanning and Git commands execute exclusively on
                the server via{" "}
                <code className="font-mono text-zinc-400">
                  POST /api/analyze
                </code>
                .
              </>
            )}
          </p>
        </section>

        {/* Error banner */}
        {error ? (
          <div className="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
            <div className="font-semibold text-rose-300">Analysis error</div>
            <p className="mt-1 text-xs">{error}</p>
          </div>
        ) : null}

        {/* Empty state */}
        {!report && !loading && !error ? (
          <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 p-12 text-center">
            <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
              <svg
                className="h-6 w-6"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
              </svg>
            </div>
            <h2 className="text-base font-medium text-zinc-100">
              Ready to analyze a repository
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
              {source === "github" ? (
                <>
                  Paste any public GitHub repository URL above (optional{" "}
                  <code className="rounded bg-zinc-800 px-1 py-0.5 font-mono text-[11px] text-zinc-200">
                    /tree/&lt;branch&gt;
                  </code>{" "}
                  supported) and click{" "}
                  <span className="font-medium text-zinc-200">
                    Analyze Repository
                  </span>{" "}
                  to inspect real dependency and co-change metrics.
                </>
              ) : (
                <>
                  Choose a quick preset above or enter any local JS/TS
                  repository path, then click{" "}
                  <span className="font-medium text-zinc-200">
                    Analyze Repository
                  </span>{" "}
                  to inspect real dependency and co-change metrics.
                </>
              )}
            </p>
          </div>
        ) : null}

        {/* Loading skeleton */}
        {loading ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-24 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/60"
                />
              ))}
            </div>
            <div className="h-72 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/40" />
          </div>
        ) : null}

        {/* Actual analysis results */}
        {report && !loading && depSummary ? (
          <div className="space-y-6">
            {/* Run metadata */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
              <div className="flex flex-wrap items-center gap-2 truncate font-mono">
                <span>Target:</span>
                {report.repository ? (
                  <a
                    href={report.repository.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-indigo-300 hover:text-indigo-200 hover:underline"
                  >
                    {report.repository.owner}/{report.repository.repo}
                  </a>
                ) : (
                  <span className="text-zinc-200">{report.repoPath}</span>
                )}
                {report.repository ? (
                  <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400">
                    {report.repository.ref}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {report.gitStatus.available && gitSummary ? (
                  <span>
                    Git: {gitSummary.analyzedCommits} analyzed /{" "}
                    {gitSummary.skippedLargeCommits} large skipped
                  </span>
                ) : (
                  <span className="text-amber-300">
                    Git unavailable ({report.gitStatus.reason})
                  </span>
                )}
                {report.githubRateLimit &&
                report.githubRateLimit.remaining !== null &&
                report.githubRateLimit.limit !== null ? (
                  <span className="font-mono text-[11px] text-zinc-500">
                    API quota: {report.githubRateLimit.remaining}/
                    {report.githubRateLimit.limit}
                  </span>
                ) : null}
                <span className="font-mono text-zinc-500">
                  {new Date(report.analyzedAt).toLocaleTimeString()}
                </span>
              </div>
            </div>

            {report.gitStatus.notice ? (
              <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
                {report.gitStatus.notice}
              </div>
            ) : null}

            {/* Metric summary cards */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              <MetricCard
                label="Files Analyzed"
                value={depSummary.totalFiles}
                accent="zinc"
                subtext="JS/TS source files"
              />
              <MetricCard
                label="Internal Deps"
                value={depSummary.internalEdges}
                accent="indigo"
                subtext="Relative AST imports"
              />
              <MetricCard
                label="External Deps"
                value={depSummary.externalEdges}
                accent="violet"
                subtext="Packages / built-ins"
              />
              <MetricCard
                label="Unresolved"
                value={depSummary.unresolvedEdges}
                accent={depSummary.unresolvedEdges > 0 ? "rose" : "emerald"}
                subtext="Missing / non-JS"
              />
              <MetricCard
                label="Co-Change Pairs"
                value={meaningfulCoChangePairs}
                accent={
                  meaningfulCoChangePairs > 0
                    ? "amber"
                    : historyQuality?.isInsufficient
                      ? "zinc"
                      : "emerald"
                }
                subtext={
                  weakPairCount > 0
                    ? `${hiddenCount} hidden (≥2) · ${weakPairCount} raw weak`
                    : `${hiddenCount} hidden (≥2 commits)`
                }
              />
              <MetricCard
                label="Circular Deps"
                value={depSummary.circularDependencies.length}
                accent={
                  depSummary.circularDependencies.length > 0
                    ? "rose"
                    : "emerald"
                }
                subtext="Structural loops"
              />
            </div>

            {/* Insufficient history warning banner */}
            {historyQuality?.isInsufficient && historyQuality.warningMessage ? (
              <div className="flex flex-col gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <div className="font-semibold text-amber-300">
                    Insufficient Git history ({historyQuality.analyzedCommits}{" "}
                    analyzed commit
                    {historyQuality.analyzedCommits === 1 ? "" : "s"})
                  </div>
                  <p className="text-amber-100/85">
                    {historyQuality.warningMessage} Co-change indicates
                    correlation, not causation.
                  </p>
                </div>
                {weakPairCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCoChangeInitialFilter("raw");
                      setCoChangeViewVersion((v) => v + 1);
                      setActiveTab("cochanges");
                    }}
                    className="shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-medium text-amber-200 transition-colors hover:bg-amber-500/25"
                  >
                    View Raw Data ({weakPairCount})
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* View tabs */}
            <div className="flex flex-wrap items-center gap-1 border-b border-zinc-800/80">
              {(
                [
                  ["explorer", "Dependency Explorer & Impact"],
                  [
                    "cochanges",
                    `Co-Change Pairs (${meaningfulCoChangePairs})`,
                  ],
                  [
                    "issues",
                    `Cycles & Issues (${depSummary.circularDependencies.length + depSummary.unresolvedEdges})`,
                  ],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                    activeTab === tab
                      ? "border-indigo-500 text-indigo-200"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Active tab content */}
            {activeTab === "explorer" ? (
              <FileExplorer
                graph={report.dependencies}
                fileSummaries={report.impact.fileSummaries}
                selectedFile={selectedFile}
                onSelectFile={setSelectedFile}
              />
            ) : activeTab === "cochanges" ? (
              <CoChangeTable
                key={`${report.analyzedAt}-${coChangeViewVersion}`}
                initialFilter={coChangeInitialFilter}
                hiddenRelationships={report.impact.hiddenRelationships}
                reinforcedRelationships={report.impact.reinforcedRelationships}
                rawCoChangePairs={report.impact.rawCoChangePairs}
                historyQuality={report.impact.historyQuality}
                gitStatus={report.gitStatus}
              />
            ) : (
              <CyclesAndIssuesPanel
                graph={report.dependencies}
                onSelectFile={handleSelectFileAndOpenExplorer}
              />
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
