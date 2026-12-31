import type { DependencyGraph, ImportKind } from "./dependency";
import type { CoChangePair, GitHistoryAnalysis } from "./git";

export type RelationshipKind = "structural" | "historical" | "both";

export type EvidenceStrength = "meaningful" | "weak";

export type RelationshipCategory =
  | "api-types"
  | "source-test"
  | "dependency-management"
  | "documentation"
  | "ci-build-release"
  | "other";

export interface RelationshipClassification {
  category: RelationshipCategory;
  label: string;
  reason: string;
}

export interface HistoryQuality {
  analyzedCommits: number;
  minCommitsRecommended: number;
  minSharedCommitsForMeaningful: number;
  isInsufficient: boolean;
  meaningfulHiddenCount: number;
  meaningfulReinforcedCount: number;
  weakPairCount: number;
  warningMessage?: string;
}

export interface StructuralEvidence {
  from: string;
  to: string;
  specifier: string;
  kind: ImportKind;
  isTypeOnly: boolean;
  line: number;
  column: number;
  reason: string;
}

export interface CoChangeRelationship extends CoChangePair {
  relationshipKind: "historical" | "both";
  evidenceStrength: EvidenceStrength;
  classification: RelationshipClassification;
  bothInDependencyGraph: boolean;
  structuralReasons: string[];
  historicalReason: string;
}

export interface FileCoChangePartner {
  file: string;
  relationshipKind: "historical" | "both";
  evidenceStrength: EvidenceStrength;
  sharedCommits: number;
  coChangeFrequency: number;
  conditionalRatio: number;
  sampleCommits: CoChangePair["sampleCommits"];
  reason: string;
}

export interface FileImpactSummary {
  path: string;
  directDependencies: StructuralEvidence[];
  directDependents: StructuralEvidence[];
  transitiveDependents: string[];
  externalDependencies: string[];
  unresolvedImports: string[];
  coChangePartners: FileCoChangePartner[];
  cycles: string[][];
}

export interface GitAnalysisStatus {
  available: boolean;
  reason?: string;
}

export interface ImpactReportData {
  /** Meaningful hidden-coupling findings (no direct import, >= minimum shared commits). */
  hiddenRelationships: CoChangeRelationship[];
  /** Meaningful reinforced pairs (direct import + >= minimum shared commits). */
  reinforcedRelationships: CoChangeRelationship[];
  /** All detected co-change pairs including weak single-commit pairs (raw data). */
  rawCoChangePairs: CoChangeRelationship[];
  historyQuality: HistoryQuality;
  fileSummaries: Record<string, FileImpactSummary>;
}

export interface BlastRadiusReport {
  analyzedAt: string;
  repoPath: string;
  gitStatus: GitAnalysisStatus;
  dependencies: DependencyGraph;
  git: GitHistoryAnalysis | null;
  impact: ImpactReportData;
}

export interface RepoPreset {
  id: string;
  label: string;
  path: string;
  description: string;
}

export interface AnalyzeRequestPayload {
  repoPath: string;
  maxCommits?: number;
  maxFilesPerCommit?: number;
  minSharedCommits?: number;
}
