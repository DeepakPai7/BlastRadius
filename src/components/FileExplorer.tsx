"use client";

import { useMemo, useState } from "react";
import type { DependencyGraph } from "@/types/dependency";
import type { FileImpactSummary } from "@/types/report";

type FileFilter = "all" | "cycle" | "cochange" | "unresolved";

interface FileExplorerProps {
  graph: DependencyGraph;
  fileSummaries: Record<string, FileImpactSummary>;
  selectedFile: string | null;
  onSelectFile: (file: string) => void;
}

function formatPct(ratio: number): string {
  return `${Math.round(ratio * 1000) / 10}%`;
}

export function FileExplorer({
  graph,
  fileSummaries,
  selectedFile,
  onSelectFile,
}: FileExplorerProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FileFilter>("all");

  const filteredFiles = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return graph.files.filter((file) => {
      if (normalized && !file.toLowerCase().includes(normalized)) {
        return false;
      }
      const summary = fileSummaries[file];
      if (!summary) {
        return false;
      }
      if (filter === "cycle") {
        return summary.cycles.length > 0;
      }
      if (filter === "cochange") {
        return summary.coChangePartners.some(
          (p) => p.evidenceStrength === "meaningful",
        );
      }
      if (filter === "unresolved") {
        return summary.unresolvedImports.length > 0;
      }
      return true;
    });
  }, [graph.files, fileSummaries, query, filter]);

  const activeFile =
    selectedFile && fileSummaries[selectedFile]
      ? selectedFile
      : filteredFiles[0] ?? null;

  const summary = activeFile ? fileSummaries[activeFile] : null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* File list sidebar */}
      <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/50 lg:col-span-4">
        <div className="space-y-3 border-b border-zinc-800/80 p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Source Files
            </h3>
            <span className="font-mono text-xs text-zinc-500">
              {filteredFiles.length}/{graph.files.length}
            </span>
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter files..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500/70 focus:outline-none focus:ring-1 focus:ring-indigo-500/40"
          />
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "All"],
                ["cochange", "Co-changes"],
                ["cycle", "In Cycle"],
                ["unresolved", "Unresolved"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  filter === value
                    ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                    : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="max-h-[560px] divide-y divide-zinc-800/50 overflow-y-auto">
          {filteredFiles.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">
              No files match the current filter.
            </div>
          ) : (
            filteredFiles.map((file) => {
              const item = fileSummaries[file];
              const isSelected = file === activeFile;
              const hiddenCount = item.coChangePartners.filter(
                (p) =>
                  p.relationshipKind === "historical" &&
                  p.evidenceStrength === "meaningful",
              ).length;

              return (
                <button
                  key={file}
                  type="button"
                  onClick={() => onSelectFile(file)}
                  className={`flex w-full flex-col gap-1.5 px-3 py-2.5 text-left transition-colors ${
                    isSelected
                      ? "bg-indigo-500/10 text-zinc-50 ring-1 ring-inset ring-indigo-500/30"
                      : "text-zinc-300 hover:bg-zinc-800/40"
                  }`}
                >
                  <span className="truncate font-mono text-xs">{file}</span>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-indigo-300">
                      ↓{item.directDependencies.length}
                    </span>
                    <span className="rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-violet-300">
                      ↑{item.directDependents.length}
                    </span>
                    {hiddenCount > 0 ? (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-amber-300">
                        ~{hiddenCount} hidden
                      </span>
                    ) : null}
                    {item.cycles.length > 0 ? (
                      <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">
                        cycle
                      </span>
                    ) : null}
                    {item.unresolvedImports.length > 0 ? (
                      <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">
                        {item.unresolvedImports.length} unresolved
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Selected file impact report */}
      <div className="space-y-4 rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5 lg:col-span-8">
        {!summary ? (
          <div className="flex h-full min-h-[260px] items-center justify-center text-sm text-zinc-500">
            Select a source file to inspect its structural dependencies and
            historical impact.
          </div>
        ) : (
          <>
            <div className="space-y-2 border-b border-zinc-800/80 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="break-all font-mono text-sm font-semibold text-zinc-100">
                  {summary.path}
                </h3>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 font-mono text-indigo-300">
                    Blast Radius: {summary.transitiveDependents.length} file
                    {summary.transitiveDependents.length === 1 ? "" : "s"}
                  </span>
                  {summary.cycles.length > 0 ? (
                    <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-rose-300">
                      Part of {summary.cycles.length} cycle
                      {summary.cycles.length === 1 ? "" : "s"}
                    </span>
                  ) : null}
                </div>
              </div>
              <p className="text-xs text-zinc-400">
                Structural relationships come from static JS/TS import AST
                parsing. Historical relationships come from non-merge Git
                commits touching files together.
              </p>
            </div>

            {/* Transitive blast radius summary */}
            <section className="space-y-2">
              <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                <span className="h-2 w-2 rounded-full bg-violet-400" />
                Downstream Impact (Transitive Dependents)
              </h4>
              {summary.transitiveDependents.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  No analyzed files directly or transitively import this file.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {summary.transitiveDependents.map((dep) => (
                    <button
                      key={dep}
                      type="button"
                      onClick={() => onSelectFile(dep)}
                      className="rounded-md border border-violet-500/25 bg-violet-500/10 px-2 py-1 font-mono text-[11px] text-violet-200 transition-colors hover:border-violet-400/50"
                    >
                      {dep}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Structural: direct imports & dependents */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <section className="space-y-2 rounded-lg border border-indigo-500/20 bg-zinc-950/60 p-3.5">
                <h4 className="flex items-center justify-between text-xs font-semibold text-indigo-300">
                  <span>Structural Imports (depends on)</span>
                  <span className="font-mono text-[11px] text-indigo-400">
                    {summary.directDependencies.length}
                  </span>
                </h4>
                {summary.directDependencies.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    No internal relative imports.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {summary.directDependencies.map((edge, idx) => (
                      <li
                        key={`${edge.to}-${edge.line}-${idx}`}
                        className="rounded-md border border-zinc-800/80 bg-zinc-900/70 p-2"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectFile(edge.to)}
                          className="break-all text-left font-mono text-xs text-indigo-200 hover:underline"
                        >
                          {edge.to}
                        </button>
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Why: {edge.reason}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-2 rounded-lg border border-indigo-500/20 bg-zinc-950/60 p-3.5">
                <h4 className="flex items-center justify-between text-xs font-semibold text-indigo-300">
                  <span>Structural Dependents (imported by)</span>
                  <span className="font-mono text-[11px] text-indigo-400">
                    {summary.directDependents.length}
                  </span>
                </h4>
                {summary.directDependents.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    Not directly imported by any other analyzed file.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {summary.directDependents.map((edge, idx) => (
                      <li
                        key={`${edge.from}-${edge.line}-${idx}`}
                        className="rounded-md border border-zinc-800/80 bg-zinc-900/70 p-2"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectFile(edge.from)}
                          className="break-all text-left font-mono text-xs text-indigo-200 hover:underline"
                        >
                          {edge.from}
                        </button>
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Why: {edge.reason}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Historical co-change partners */}
            <section className="space-y-2 rounded-lg border border-amber-500/20 bg-zinc-950/60 p-3.5">
              {(() => {
                const meaningfulPartners = summary.coChangePartners.filter(
                  (p) => p.evidenceStrength === "meaningful",
                );
                const weakPartnerCount =
                  summary.coChangePartners.length - meaningfulPartners.length;

                return (
                  <>
                    <h4 className="flex items-center justify-between text-xs font-semibold text-amber-300">
                      <span>Historical Co-Change Partners (≥2 shared commits)</span>
                      <span className="font-mono text-[11px] text-amber-400">
                        {meaningfulPartners.length}
                      </span>
                    </h4>
                    {meaningfulPartners.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        No recurring co-change pairs found for this file.
                        {weakPartnerCount > 0
                          ? ` (${weakPartnerCount} single-commit pair${weakPartnerCount === 1 ? "" : "s"} excluded as weak evidence — inspect in Co-Change Pairs → Raw Data.)`
                          : ""}
                      </p>
                    ) : (
                      <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
                        {meaningfulPartners.slice(0, 20).map((partner) => {
                          const isHidden =
                            partner.relationshipKind === "historical";
                          return (
                            <li
                              key={partner.file}
                              className="rounded-md border border-zinc-800/80 bg-zinc-900/70 p-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="break-all font-mono text-xs text-zinc-100">
                                  {partner.file}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                    isHidden
                                      ? "border border-amber-500/30 bg-amber-500/15 text-amber-300"
                                      : "border border-violet-500/30 bg-violet-500/15 text-violet-300"
                                  }`}
                                >
                                  {isHidden
                                    ? "Hidden (Historical Only)"
                                    : "Structural + Historical"}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-zinc-400">
                                Why: {partner.reason}
                              </p>
                              <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[10px] text-zinc-500">
                                <span>shared: {partner.sharedCommits}</span>
                                <span>
                                  jaccard: {formatPct(partner.coChangeFrequency)}
                                </span>
                                {partner.sampleCommits[0] ? (
                                  <span className="truncate">
                                    latest:{" "}
                                    {partner.sampleCommits[0].hash.slice(0, 7)}{" "}
                                    &ldquo;{partner.sampleCommits[0].subject}
                                    &rdquo;
                                  </span>
                                ) : null}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <p className="text-[10px] text-zinc-500">
                      Co-change reflects historical correlation, not causation.
                    </p>
                  </>
                );
              })()}
            </section>

            {/* External & unresolved */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <section className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5">
                <h4 className="text-xs font-semibold text-zinc-300">
                  External Packages ({summary.externalDependencies.length})
                </h4>
                {summary.externalDependencies.length === 0 ? (
                  <p className="text-xs text-zinc-500">None.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {summary.externalDependencies.map((pkg) => (
                      <span
                        key={pkg}
                        className="rounded border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                      >
                        {pkg}
                      </span>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-2 rounded-lg border border-rose-500/20 bg-zinc-950/60 p-3.5">
                <h4 className="text-xs font-semibold text-rose-300">
                  Unresolved Imports ({summary.unresolvedImports.length})
                </h4>
                {summary.unresolvedImports.length === 0 ? (
                  <p className="text-xs text-zinc-500">None.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {summary.unresolvedImports.map((spec) => (
                      <span
                        key={spec}
                        className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 font-mono text-[11px] text-rose-200"
                      >
                        {spec}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
