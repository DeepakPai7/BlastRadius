export type ImportKind =
  | "import"
  | "export-from"
  | "dynamic-import"
  | "require";

export type ResolutionStatus = "internal" | "external" | "unresolved";

export type AnalysisErrorStage = "scan" | "read" | "parse" | "resolve";

export interface AnalysisError {
  filePath?: string;
  stage: AnalysisErrorStage;
  message: string;
}

export interface ParsedImport {
  specifier: string;
  kind: ImportKind;
  isTypeOnly: boolean;
  line: number;
  column: number;
}

export interface FileParseResult {
  filePath: string;
  imports: ParsedImport[];
  diagnostics: AnalysisError[];
}

export interface DependencyEdge {
  from: string;
  to: string | null;
  specifier: string;
  kind: ImportKind;
  isTypeOnly: boolean;
  status: ResolutionStatus;
  line: number;
  column: number;
}

export interface FileNode {
  path: string;
  dependencies: string[];
  dependents: string[];
  externalDependencies: string[];
  unresolvedImports: string[];
}

export interface DependencyGraphSummary {
  totalFiles: number;
  totalEdges: number;
  internalEdges: number;
  externalEdges: number;
  unresolvedEdges: number;
  circularDependencies: string[][];
}

export interface DependencyGraph {
  rootDir: string;
  files: string[];
  nodes: Record<string, FileNode>;
  edges: DependencyEdge[];
  errors: AnalysisError[];
  summary: DependencyGraphSummary;
}

export interface AnalyzeOptions {
  /** Additional or replacement directory names to skip while scanning. */
  ignoreDirs?: string[];
  /** Whether to include type-only imports/re-exports in the graph. Defaults to true. */
  includeTypeOnly?: boolean;
}
