import type { DependencyEdge, DependencyGraph } from "../types/dependency";
import type { GitHistoryAnalysis } from "../types/git";
import type {
  CoChangeRelationship,
  EvidenceStrength,
  FileCoChangePartner,
  FileImpactSummary,
  HistoryQuality,
  ImpactReportData,
  StructuralEvidence,
} from "../types/report";
import { classifyFilePair } from "./relationshipClassifier";

export const MIN_SHARED_COMMITS_FOR_MEANINGFUL = 2;
export const MIN_COMMITS_FOR_RELIABLE_HISTORY = 5;

function canonicalPairKey(a: string, b: string): string {
  return a.localeCompare(b) <= 0 ? `${a}\0${b}` : `${b}\0${a}`;
}

function describeImportKind(edge: DependencyEdge): string {
  const prefix = edge.isTypeOnly ? "type-only " : "";
  switch (edge.kind) {
    case "import":
      return `${prefix}ES import`;
    case "export-from":
      return `${prefix}re-export`;
    case "dynamic-import":
      return "dynamic import()";
    case "require":
      return `${prefix}CommonJS require()`;
  }
}

function toStructuralEvidence(edge: DependencyEdge): StructuralEvidence {
  const target = edge.to ?? edge.specifier;
  const kindLabel = describeImportKind(edge);
  return {
    from: edge.from,
    to: target,
    specifier: edge.specifier,
    kind: edge.kind,
    isTypeOnly: edge.isTypeOnly,
    line: edge.line,
    column: edge.column,
    reason: `${kindLabel} "${edge.specifier}" at line ${edge.line}, col ${edge.column}`,
  };
}

function computeTransitiveDependents(
  startFile: string,
  graph: DependencyGraph,
): string[] {
  const visited = new Set<string>([startFile]);
  const queue: string[] = [startFile];
  const result: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      continue;
    }
    const node = graph.nodes[current];
    if (!node) {
      continue;
    }
    for (const dependent of node.dependents) {
      if (!visited.has(dependent)) {
        visited.add(dependent);
        result.push(dependent);
        queue.push(dependent);
      }
    }
  }

  return result.sort((a, b) => a.localeCompare(b));
}

function formatPct(ratio: number): string {
  return `${Math.round(ratio * 1000) / 10}%`;
}

export function buildImpactReport(
  dependencies: DependencyGraph,
  git: GitHistoryAnalysis | null,
): ImpactReportData {
  const analyzedFileSet = new Set(dependencies.files);

  const outgoingByFile = new Map<string, StructuralEvidence[]>();
  const incomingByFile = new Map<string, StructuralEvidence[]>();
  const structuralPairReasons = new Map<string, string[]>();

  for (const file of dependencies.files) {
    outgoingByFile.set(file, []);
    incomingByFile.set(file, []);
  }

  for (const edge of dependencies.edges) {
    if (edge.status !== "internal" || edge.to === null) {
      continue;
    }

    const evidence = toStructuralEvidence(edge);
    outgoingByFile.get(edge.from)?.push(evidence);
    incomingByFile.get(edge.to)?.push(evidence);

    const key = canonicalPairKey(edge.from, edge.to);
    let reasons = structuralPairReasons.get(key);
    if (!reasons) {
      reasons = [];
      structuralPairReasons.set(key, reasons);
    }
    const shortReason = `${edge.from} -> ${edge.to} (${evidence.reason})`;
    if (!reasons.includes(shortReason)) {
      reasons.push(shortReason);
    }
  }

  const cyclesByFile = new Map<string, string[][]>();
  for (const cycle of dependencies.summary.circularDependencies) {
    const uniqueInCycle = new Set(cycle);
    for (const file of uniqueInCycle) {
      const list = cyclesByFile.get(file) ?? [];
      list.push(cycle);
      cyclesByFile.set(file, list);
    }
  }

  const hiddenRelationships: CoChangeRelationship[] = [];
  const reinforcedRelationships: CoChangeRelationship[] = [];
  const rawCoChangePairs: CoChangeRelationship[] = [];
  const partnersByFile = new Map<string, FileCoChangePartner[]>();
  let weakPairCount = 0;

  if (git) {
    for (const pair of git.pairs) {
      const key = canonicalPairKey(pair.fileA, pair.fileB);
      const structuralReasons = structuralPairReasons.get(key) ?? [];
      const hasStructuralLink = structuralReasons.length > 0;
      const bothInDependencyGraph =
        analyzedFileSet.has(pair.fileA) && analyzedFileSet.has(pair.fileB);
      const evidenceStrength: EvidenceStrength =
        pair.sharedCommits >= MIN_SHARED_COMMITS_FOR_MEANINGFUL
          ? "meaningful"
          : "weak";

      const historicalReason =
        evidenceStrength === "meaningful"
          ? `Changed together in ${pair.sharedCommits} non-merge commits ` +
            `(${formatPct(pair.coChangeFrequency)} Jaccard co-change frequency; ` +
            `${pair.fileACommits} commits on ${pair.fileA}, ${pair.fileBCommits} on ${pair.fileB}).`
          : `Weak evidence: observed in only ${pair.sharedCommits} shared commit ` +
            `(${formatPct(pair.coChangeFrequency)} raw frequency). A single commit is not enough to establish recurring coupling.`;

      const enriched: CoChangeRelationship = {
        ...pair,
        relationshipKind: hasStructuralLink ? "both" : "historical",
        evidenceStrength,
        classification: classifyFilePair(pair.fileA, pair.fileB),
        bothInDependencyGraph,
        structuralReasons,
        historicalReason,
      };

      rawCoChangePairs.push(enriched);

      if (evidenceStrength === "weak") {
        weakPairCount += 1;
      } else if (hasStructuralLink) {
        reinforcedRelationships.push(enriched);
      } else {
        hiddenRelationships.push(enriched);
      }

      const addPartner = (
        owner: string,
        partner: string,
        conditionalRatio: number,
      ): void => {
        if (!analyzedFileSet.has(owner)) {
          return;
        }
        const list = partnersByFile.get(owner) ?? [];
        list.push({
          file: partner,
          relationshipKind: hasStructuralLink ? "both" : "historical",
          evidenceStrength,
          sharedCommits: pair.sharedCommits,
          coChangeFrequency: pair.coChangeFrequency,
          conditionalRatio,
          sampleCommits: pair.sampleCommits,
          reason:
            evidenceStrength === "weak"
              ? `Weak evidence: shared only 1 commit (not treated as recurring coupling).`
              : hasStructuralLink
                ? `Linked both by direct import and ${pair.sharedCommits} shared commits (${formatPct(conditionalRatio)} of ${owner} commits).`
                : `No direct import detected, yet changed together in ${pair.sharedCommits} commits (${formatPct(conditionalRatio)} of ${owner} commits).`,
        });
        partnersByFile.set(owner, list);
      };

      addPartner(pair.fileA, pair.fileB, pair.fileACommitRatio);
      addPartner(pair.fileB, pair.fileA, pair.fileBCommitRatio);
    }
  }

  const analyzedCommits = git?.summary.analyzedCommits ?? 0;
  const isInsufficient =
    git !== null && analyzedCommits < MIN_COMMITS_FOR_RELIABLE_HISTORY;

  let warningMessage: string | undefined;
  if (git !== null) {
    if (analyzedCommits === 0) {
      warningMessage =
        "Insufficient Git history: this repository has 0 analyzed non-merge commits, so co-change patterns cannot be determined yet.";
    } else if (analyzedCommits === 1) {
      warningMessage =
        "Insufficient Git history: only 1 analyzed commit was found. Single-commit co-changes (often initial setup or bulk edits) are excluded from hidden-coupling findings until at least 2 shared commits occur.";
    } else if (analyzedCommits < MIN_COMMITS_FOR_RELIABLE_HISTORY) {
      warningMessage =
        `Limited Git history: only ${analyzedCommits} analyzed commits found (${MIN_COMMITS_FOR_RELIABLE_HISTORY}+ recommended). Treat co-change findings as preliminary — pairs require at least ${MIN_SHARED_COMMITS_FOR_MEANINGFUL} shared commits to appear as hidden-coupling findings.`;
    }
  }

  const historyQuality: HistoryQuality = {
    analyzedCommits,
    minCommitsRecommended: MIN_COMMITS_FOR_RELIABLE_HISTORY,
    minSharedCommitsForMeaningful: MIN_SHARED_COMMITS_FOR_MEANINGFUL,
    isInsufficient,
    meaningfulHiddenCount: hiddenRelationships.length,
    meaningfulReinforcedCount: reinforcedRelationships.length,
    weakPairCount,
    warningMessage,
  };

  const fileSummaries: Record<string, FileImpactSummary> = {};
  for (const file of dependencies.files) {
    const node = dependencies.nodes[file];
    const partners = (partnersByFile.get(file) ?? []).sort((a, b) => {
      if (a.evidenceStrength !== b.evidenceStrength) {
        return a.evidenceStrength === "meaningful" ? -1 : 1;
      }
      if (b.sharedCommits !== a.sharedCommits) {
        return b.sharedCommits - a.sharedCommits;
      }
      if (b.coChangeFrequency !== a.coChangeFrequency) {
        return b.coChangeFrequency - a.coChangeFrequency;
      }
      return a.file.localeCompare(b.file);
    });

    fileSummaries[file] = {
      path: file,
      directDependencies: outgoingByFile.get(file) ?? [],
      directDependents: incomingByFile.get(file) ?? [],
      transitiveDependents: computeTransitiveDependents(file, dependencies),
      externalDependencies: node.externalDependencies,
      unresolvedImports: node.unresolvedImports,
      coChangePartners: partners,
      cycles: cyclesByFile.get(file) ?? [],
    };
  }

  return {
    hiddenRelationships,
    reinforcedRelationships,
    rawCoChangePairs,
    historyQuality,
    fileSummaries,
  };
}
