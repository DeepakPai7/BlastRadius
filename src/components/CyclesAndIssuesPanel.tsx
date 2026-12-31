"use client";

import type { DependencyGraph } from "@/types/dependency";

interface CyclesAndIssuesPanelProps {
  graph: DependencyGraph;
  onSelectFile: (file: string) => void;
}

export function CyclesAndIssuesPanel({
  graph,
  onSelectFile,
}: CyclesAndIssuesPanelProps) {
  const unresolvedEdges = graph.edges.filter((e) => e.status === "unresolved");
  const parseErrors = graph.errors.filter((e) => e.stage !== "resolve");

  return (
    <div className="space-y-6">
      {/* Circular dependencies */}
      <section className="space-y-3 rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              Circular Dependencies
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Structural import loops where files transitively depend on
              themselves.
            </p>
          </div>
          <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 font-mono text-xs text-rose-300">
            {graph.summary.circularDependencies.length}
          </span>
        </div>

        {graph.summary.circularDependencies.length === 0 ? (
          <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-xs text-emerald-300">
            No circular dependencies detected in the analyzed source files.
          </div>
        ) : (
          <div className="space-y-2">
            {graph.summary.circularDependencies.map((cycle, index) => (
              <div
                key={`${cycle.join("->")}-${index}`}
                className="flex flex-wrap items-center gap-1.5 rounded-lg border border-rose-500/25 bg-zinc-950/70 p-3 font-mono text-xs"
              >
                {cycle.map((file, stepIndex) => (
                  <span
                    key={`${file}-${stepIndex}`}
                    className="inline-flex items-center gap-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectFile(file)}
                      className="rounded border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-rose-200 hover:border-rose-400/50"
                    >
                      {file}
                    </button>
                    {stepIndex < cycle.length - 1 ? (
                      <span className="text-rose-400">→</span>
                    ) : null}
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Unresolved imports */}
      <section className="space-y-3 rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              Unresolved Imports
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Relative specifiers that did not match a JS/TS file inside the
              analyzed directory (for example missing files or non-JS assets
              like CSS).
            </p>
          </div>
          <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 font-mono text-xs text-rose-300">
            {unresolvedEdges.length}
          </span>
        </div>

        {unresolvedEdges.length === 0 ? (
          <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-xs text-emerald-300">
            All relative JS/TS imports resolved cleanly.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-zinc-800/80">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 bg-zinc-950/80 text-[11px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Source File</th>
                  <th className="px-3 py-2 font-medium">Specifier</th>
                  <th className="px-3 py-2 font-medium">Kind</th>
                  <th className="px-3 py-2 font-medium">Location</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 bg-zinc-950/40 font-mono">
                {unresolvedEdges.map((edge, index) => (
                  <tr key={`${edge.from}-${edge.specifier}-${edge.line}-${index}`}>
                    <td className="px-3 py-2 text-zinc-200">
                      <button
                        type="button"
                        onClick={() => onSelectFile(edge.from)}
                        className="hover:text-indigo-300 hover:underline"
                      >
                        {edge.from}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-rose-300">
                      {edge.specifier}
                    </td>
                    <td className="px-3 py-2 text-zinc-400">{edge.kind}</td>
                    <td className="px-3 py-2 text-zinc-500">
                      L{edge.line}:C{edge.column}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Scan/Read/Parse errors */}
      {parseErrors.length > 0 ? (
        <section className="space-y-3 rounded-xl border border-amber-500/25 bg-zinc-900/50 p-5">
          <h3 className="text-sm font-semibold text-amber-300">
            Parser / Scan Diagnostics ({parseErrors.length})
          </h3>
          <ul className="space-y-1.5 font-mono text-xs text-zinc-300">
            {parseErrors.map((err, idx) => (
              <li
                key={`${err.filePath ?? "root"}-${idx}`}
                className="rounded border border-zinc-800 bg-zinc-950/70 px-3 py-2"
              >
                <span className="text-amber-400">[{err.stage}]</span>{" "}
                {err.filePath ? (
                  <span className="text-zinc-400">{err.filePath}: </span>
                ) : null}
                {err.message}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
