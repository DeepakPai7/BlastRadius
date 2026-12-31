"use client";

import { useMemo, useState } from "react";
import type {
  CoChangeRelationship,
  GitAnalysisStatus,
  HistoryQuality,
  RelationshipCategory,
} from "@/types/report";

type PairFilter = "all" | "hidden" | "both" | "source-only" | "raw";
type CategoryFilter = "all" | RelationshipCategory;

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: RelationshipCategory;
  label: string;
  badgeClass: string;
}> = [
  {
    value: "api-types",
    label: "API / Type Declarations",
    badgeClass: "border-cyan-500/30 bg-cyan-500/10 text-cyan-300",
  },
  {
    value: "source-test",
    label: "Source ↔ Test",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  {
    value: "source-documentation",
    label: "Source ↔ Documentation",
    badgeClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-300",
  },
  {
    value: "test-documentation",
    label: "Test ↔ Documentation",
    badgeClass: "border-teal-500/30 bg-teal-500/10 text-teal-300",
  },
  {
    value: "source-source",
    label: "Source ↔ Source",
    badgeClass: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  },
  {
    value: "documentation",
    label: "Documentation ↔ Documentation",
    badgeClass: "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-300",
  },
  {
    value: "dependency-management",
    label: "Dependency Management",
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  },
  {
    value: "ci-build-release",
    label: "CI / Build / Release",
    badgeClass: "border-orange-500/30 bg-orange-500/10 text-orange-300",
  },
  {
    value: "other",
    label: "Other / Unclassified",
    badgeClass: "border-zinc-700 bg-zinc-800/70 text-zinc-300",
  },
];

const CATEGORY_BADGE_MAP: Record<RelationshipCategory, string> =
  Object.fromEntries(
    CATEGORY_OPTIONS.map((opt) => [opt.value, opt.badgeClass]),
  ) as Record<RelationshipCategory, string>;

interface CoChangeTableProps {
  initialFilter?: PairFilter;
  hiddenRelationships: CoChangeRelationship[];
  reinforcedRelationships: CoChangeRelationship[];
  rawCoChangePairs: CoChangeRelationship[];
  historyQuality: HistoryQuality;
  gitStatus: GitAnalysisStatus;
}

function formatPct(ratio: number): string {
  return `${Math.round(ratio * 1000) / 10}%`;
}

export function CoChangeTable({
  initialFilter = "hidden",
  hiddenRelationships,
  reinforcedRelationships,
  rawCoChangePairs,
  historyQuality,
  gitStatus,
}: CoChangeTableProps) {
  const [filter, setFilter] = useState<PairFilter>(initialFilter);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const viewPairs = useMemo(() => {
    const base =
      filter === "raw"
        ? rawCoChangePairs
        : filter === "hidden"
          ? hiddenRelationships
          : filter === "both"
            ? reinforcedRelationships
            : [...hiddenRelationships, ...reinforcedRelationships];

    return filter === "source-only"
      ? base.filter((p) => p.bothInDependencyGraph)
      : base;
  }, [hiddenRelationships, reinforcedRelationships, rawCoChangePairs, filter]);

  const categoryCounts = useMemo(() => {
    const counts: Record<RelationshipCategory, number> = {
      "api-types": 0,
      "source-test": 0,
      "source-documentation": 0,
      "test-documentation": 0,
      "source-source": 0,
      documentation: 0,
      "dependency-management": 0,
      "ci-build-release": 0,
      other: 0,
    };
    for (const pair of viewPairs) {
      counts[pair.classification.category] += 1;
    }
    return counts;
  }, [viewPairs]);

  const pairs = useMemo(() => {
    const filtered =
      categoryFilter === "all"
        ? viewPairs
        : viewPairs.filter((p) => p.classification.category === categoryFilter);

    return [...filtered].sort((a, b) => {
      if (a.evidenceStrength !== b.evidenceStrength) {
        return a.evidenceStrength === "meaningful" ? -1 : 1;
      }
      if (b.sharedCommits !== a.sharedCommits) {
        return b.sharedCommits - a.sharedCommits;
      }
      if (b.coChangeFrequency !== a.coChangeFrequency) {
        return b.coChangeFrequency - a.coChangeFrequency;
      }
      return a.fileA.localeCompare(b.fileA);
    });
  }, [viewPairs, categoryFilter]);

  if (!gitStatus.available) {
    return (
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-8 text-center">
        <h3 className="text-sm font-medium text-zinc-200">
          Git history unavailable for this directory
        </h3>
        <p className="mt-2 text-xs text-zinc-400">
          {gitStatus.reason ??
            "Select a Git repository to detect historical co-change pairs."}
        </p>
      </div>
    );
  }

  const meaningfulTotal =
    hiddenRelationships.length + reinforcedRelationships.length;

  return (
    <div className="space-y-4">
      {/* Insufficient history warning */}
      {historyQuality.isInsufficient && historyQuality.warningMessage ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-100">
          <div className="font-semibold text-amber-300">
            Insufficient Git history for reliable coupling evidence
          </div>
          <p className="mt-1 leading-relaxed text-amber-100/90">
            {historyQuality.warningMessage}
          </p>
          {historyQuality.weakPairCount > 0 ? (
            <p className="mt-1.5 text-amber-200/80">
              {historyQuality.weakPairCount} single-commit raw pair
              {historyQuality.weakPairCount === 1 ? " is" : "s are"} held out of
              the default hidden-coupling view and remain accessible in{" "}
              <button
                type="button"
                onClick={() => setFilter("raw")}
                className="underline decoration-amber-400/70 underline-offset-2 hover:text-amber-100"
              >
                Raw Data (incl. 1-commit)
              </button>
              .
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Correlation & heuristic disclaimer */}
      <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5 text-[11px] text-zinc-400">
        <span className="font-medium text-zinc-300">Note:</span> Co-change
        measures <span className="text-zinc-200">correlation, not causation</span>
        . Category labels are{" "}
        <span className="text-zinc-200">heuristic guesses</span> inferred from
        file paths and extensions — they organize pairs for review and do not
        prove functional coupling. Default views require at least{" "}
        <span className="font-mono text-zinc-200">
          {historyQuality.minSharedCommitsForMeaningful}
        </span>{" "}
        shared non-merge commits.
      </div>

      {/* View filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["hidden", `Hidden Coupling (${hiddenRelationships.length})`],
              ["all", `Meaningful All (${meaningfulTotal})`],
              [
                "both",
                `Structural + Historical (${reinforcedRelationships.length})`,
              ],
              ["source-only", "Both in JS/TS Graph"],
              [
                "raw",
                `Raw Data (incl. 1-commit: ${rawCoChangePairs.length})`,
              ],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                filter === value
                  ? value === "raw"
                    ? "border-zinc-500/60 bg-zinc-800 text-zinc-100"
                    : "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                  : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-zinc-500">
          Showing {Math.min(pairs.length, 60)} of {pairs.length} pairs
        </span>
      </div>

      {/* Category filters */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] font-medium text-zinc-500">
          Category (heuristic):
        </span>
        <button
          type="button"
          onClick={() => setCategoryFilter("all")}
          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
            categoryFilter === "all"
              ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
              : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
          }`}
        >
          All ({viewPairs.length})
        </button>
        {CATEGORY_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => setCategoryFilter(opt.value)}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              categoryFilter === opt.value
                ? opt.badgeClass
                : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
            }`}
          >
            {opt.label} ({categoryCounts[opt.value]})
          </button>
        ))}
      </div>

      {pairs.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-8 text-center">
          <h3 className="text-sm font-medium text-zinc-200">
            No meaningful recurring relationships found (≥
            {historyQuality.minSharedCommitsForMeaningful} shared commits)
          </h3>
          <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-zinc-400">
            {historyQuality.weakPairCount > 0 ? (
              <>
                {historyQuality.weakPairCount} single-commit co-change pair
                {historyQuality.weakPairCount === 1 ? " was" : "s were"} detected
                but excluded from strong hidden-coupling findings because one
                shared commit is weak evidence.
              </>
            ) : (
              "No pairs matched the selected filter in the analyzed non-merge commits."
            )}
          </p>
          {historyQuality.weakPairCount > 0 && filter !== "raw" ? (
            <button
              type="button"
              onClick={() => setFilter("raw")}
              className="mt-4 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-500 hover:text-zinc-100"
            >
              Inspect Raw Single-Commit Data ({rawCoChangePairs.length})
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2">
          {pairs.slice(0, 60).map((pair) => {
            const key = `${pair.fileA}\0${pair.fileB}`;
            const isWeak = pair.evidenceStrength === "weak";
            const isHidden = pair.relationshipKind === "historical";
            const isExpanded = expandedKey === key;

            return (
              <div
                key={key}
                className={`rounded-xl border transition-colors ${
                  isWeak
                    ? "border-zinc-800/70 bg-zinc-950/40 hover:border-zinc-700"
                    : "border-zinc-800/80 bg-zinc-900/50 hover:border-zinc-700/80"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedKey(isExpanded ? null : key)}
                  className="flex w-full flex-col gap-3 p-4 text-left md:flex-row md:items-center md:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-zinc-100">
                      <span className="break-all">{pair.fileA}</span>
                      <span className="text-zinc-500">↔</span>
                      <span className="break-all">{pair.fileB}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isWeak ? (
                        <span className="rounded-full border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-[10px] font-medium text-zinc-400">
                          Weak Evidence (1 commit — raw data)
                        </span>
                      ) : isHidden ? (
                        <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                          Historical Only (Hidden Coupling)
                        </span>
                      ) : (
                        <span className="rounded-full border border-violet-500/30 bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-300">
                          Structural + Historical
                        </span>
                      )}
                      {pair.bothInDependencyGraph ? (
                        <span className="rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-300">
                          Both in JS/TS graph
                        </span>
                      ) : null}
                      <span
                        title={pair.classification.reason}
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${CATEGORY_BADGE_MAP[pair.classification.category]}`}
                      >
                        {pair.classification.label}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-5">
                    <div className="text-right">
                      <div className="font-mono text-sm font-semibold text-zinc-100">
                        {pair.sharedCommits}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        shared commit{pair.sharedCommits === 1 ? "" : "s"}
                      </div>
                    </div>
                    <div className="w-28 space-y-1">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="text-zinc-400">raw freq</span>
                        <span
                          className={
                            isWeak
                              ? "text-zinc-400"
                              : isHidden
                                ? "text-amber-300"
                                : "text-violet-300"
                          }
                        >
                          {formatPct(pair.coChangeFrequency)}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                        <div
                          className={`h-full rounded-full ${
                            isWeak
                              ? "bg-zinc-600"
                              : isHidden
                                ? "bg-amber-400"
                                : "bg-violet-400"
                          }`}
                          style={{
                            width: `${Math.min(100, Math.round(pair.coChangeFrequency * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </button>

                {isExpanded ? (
                  <div className="space-y-3 border-t border-zinc-800/80 bg-zinc-950/60 p-4 text-xs">
                    <div>
                      <div
                        className={`font-semibold ${
                          isWeak ? "text-zinc-300" : "text-amber-300"
                        }`}
                      >
                        Why detected (Historical evidence)
                      </div>
                      <p className="mt-1 text-zinc-300">
                        {pair.historicalReason}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-4 font-mono text-[11px] text-zinc-500">
                        <span>
                          P({pair.fileB} | {pair.fileA}) ={" "}
                          {formatPct(pair.fileACommitRatio)}
                        </span>
                        <span>
                          P({pair.fileA} | {pair.fileB}) ={" "}
                          {formatPct(pair.fileBCommitRatio)}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="font-semibold text-zinc-300">
                        Category (heuristic) — {pair.classification.label}
                      </div>
                      <p className="mt-1 text-zinc-400">
                        {pair.classification.reason} This label is derived from
                        file paths and extensions only and does not prove
                        functional coupling.
                      </p>
                    </div>

                    {pair.structuralReasons.length > 0 ? (
                      <div>
                        <div className="font-semibold text-indigo-300">
                          Why detected (Structural evidence)
                        </div>
                        <ul className="mt-1 space-y-1 font-mono text-[11px] text-zinc-300">
                          {pair.structuralReasons.map((reason) => (
                            <li key={reason}>• {reason}</li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <p className="text-[11px] text-zinc-400">
                        No direct import edge exists between these files in the
                        dependency graph. Co-change alone reflects correlation,
                        not proof of coupling.
                      </p>
                    )}

                    {pair.sampleCommits.length > 0 ? (
                      <div>
                        <div className="font-semibold text-zinc-300">
                          Sample commits
                        </div>
                        <ul className="mt-1 space-y-1 font-mono text-[11px] text-zinc-400">
                          {pair.sampleCommits.map((commit) => (
                            <li key={commit.hash} className="truncate">
                              <span className="text-violet-300">
                                {commit.hash.slice(0, 7)}
                              </span>{" "}
                              — {commit.subject}{" "}
                              <span className="text-zinc-600">
                                ({commit.date.slice(0, 10)})
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
