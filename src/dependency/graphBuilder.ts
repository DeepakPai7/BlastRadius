import fs from "node:fs";
import path from "node:path";
import {
  isSupportedSourceFile,
  parseSourceImports,
} from "../parser/sourceParser";
import type {
  AnalysisError,
  AnalyzeOptions,
  DependencyEdge,
  DependencyGraph,
  FileNode,
} from "../types/dependency";
import { resolveImportSpecifier, toPosixPath } from "./resolver";

export const DEFAULT_IGNORE_DIRS = [
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
] as const;

function validateRootDirectory(rootDir: string): string {
  const rootDirAbs = path.resolve(rootDir);

  let stats: fs.Stats;
  try {
    stats = fs.statSync(rootDirAbs);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot access project directory "${rootDirAbs}": ${reason}`);
  }

  if (!stats.isDirectory()) {
    throw new Error(`Target path "${rootDirAbs}" is not a directory.`);
  }

  return rootDirAbs;
}

export function collectSourceFiles(
  rootDirAbs: string,
  ignoreDirs: Set<string>,
): { files: string[]; errors: AnalysisError[] } {
  const files: string[] = [];
  const errors: AnalysisError[] = [];

  const walk = (currentDir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      errors.push({
        filePath: toPosixPath(path.relative(rootDirAbs, currentDir)) || ".",
        stage: "scan",
        message: `Failed to read directory: ${reason}`,
      });
      return;
    }

    for (const entry of entries) {
      // Skip symbolic links to avoid infinite directory loops.
      if (entry.isSymbolicLink()) {
        continue;
      }

      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        if (!ignoreDirs.has(entry.name)) {
          walk(fullPath);
        }
        continue;
      }

      if (entry.isFile() && isSupportedSourceFile(entry.name)) {
        files.push(toPosixPath(path.relative(rootDirAbs, fullPath)));
      }
    }
  };

  walk(rootDirAbs);
  files.sort((a, b) => a.localeCompare(b));

  return { files, errors };
}

function canonicalizeCycle(cycle: string[]): string[] {
  let minIndex = 0;
  for (let i = 1; i < cycle.length; i++) {
    if (cycle[i].localeCompare(cycle[minIndex]) < 0) {
      minIndex = i;
    }
  }
  const rotated = [...cycle.slice(minIndex), ...cycle.slice(0, minIndex)];
  return [...rotated, rotated[0]];
}

export function findCircularDependencies(
  nodes: Record<string, FileNode>,
): string[][] {
  const visited = new Set<string>();
  const stack: string[] = [];
  const onStack = new Map<string, number>();
  const seenKeys = new Set<string>();
  const cycles: string[][] = [];

  const dfs = (file: string): void => {
    visited.add(file);
    onStack.set(file, stack.length);
    stack.push(file);

    const node = nodes[file];
    if (node) {
      for (const dep of node.dependencies) {
        const cycleStart = onStack.get(dep);
        if (cycleStart !== undefined) {
          const canonical = canonicalizeCycle(stack.slice(cycleStart));
          const key = canonical.join(" -> ");
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            cycles.push(canonical);
          }
        } else if (!visited.has(dep)) {
          dfs(dep);
        }
      }
    }

    stack.pop();
    onStack.delete(file);
  };

  for (const file of Object.keys(nodes).sort((a, b) => a.localeCompare(b))) {
    if (!visited.has(file)) {
      dfs(file);
    }
  }

  return cycles.sort((a, b) => a.join(" -> ").localeCompare(b.join(" -> ")));
}

function sortUnique(values: Set<string>): string[] {
  return [...values].sort((a, b) => a.localeCompare(b));
}

export function buildDependencyGraph(
  rootDir: string,
  options: AnalyzeOptions = {},
): DependencyGraph {
  const rootDirAbs = validateRootDirectory(rootDir);
  const includeTypeOnly = options.includeTypeOnly ?? true;
  const ignoreDirs = new Set<string>([
    ...DEFAULT_IGNORE_DIRS,
    ...(options.ignoreDirs ?? []),
  ]);

  const { files, errors } = collectSourceFiles(rootDirAbs, ignoreDirs);
  const existingFiles = new Set<string>(files);

  const depSets: Record<string, Set<string>> = {};
  const dependentSets: Record<string, Set<string>> = {};
  const externalSets: Record<string, Set<string>> = {};
  const unresolvedSets: Record<string, Set<string>> = {};

  for (const file of files) {
    depSets[file] = new Set();
    dependentSets[file] = new Set();
    externalSets[file] = new Set();
    unresolvedSets[file] = new Set();
  }

  const edges: DependencyEdge[] = [];
  let internalEdges = 0;
  let externalEdges = 0;
  let unresolvedEdges = 0;

  for (const relFile of files) {
    const absFile = path.join(rootDirAbs, relFile);

    let sourceText: string;
    try {
      sourceText = fs.readFileSync(absFile, "utf8");
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      errors.push({
        filePath: relFile,
        stage: "read",
        message: `Failed to read file: ${reason}`,
      });
      continue;
    }

    const parseResult = parseSourceImports(sourceText, relFile);
    errors.push(...parseResult.diagnostics);

    for (const parsedImport of parseResult.imports) {
      if (!includeTypeOnly && parsedImport.isTypeOnly) {
        continue;
      }

      const resolution = resolveImportSpecifier(
        absFile,
        parsedImport.specifier,
        rootDirAbs,
        existingFiles,
      );

      edges.push({
        from: relFile,
        to: resolution.resolvedPath,
        specifier: parsedImport.specifier,
        kind: parsedImport.kind,
        isTypeOnly: parsedImport.isTypeOnly,
        status: resolution.status,
        line: parsedImport.line,
        column: parsedImport.column,
      });

      if (resolution.status === "internal" && resolution.resolvedPath !== null) {
        internalEdges += 1;
        depSets[relFile].add(resolution.resolvedPath);
        dependentSets[resolution.resolvedPath].add(relFile);
      } else if (resolution.status === "external") {
        externalEdges += 1;
        externalSets[relFile].add(parsedImport.specifier);
      } else {
        unresolvedEdges += 1;
        unresolvedSets[relFile].add(parsedImport.specifier);
        errors.push({
          filePath: relFile,
          stage: "resolve",
          message: `Unresolved import "${parsedImport.specifier}" at line ${parsedImport.line}, col ${parsedImport.column}`,
        });
      }
    }
  }

  const nodes: Record<string, FileNode> = {};
  for (const file of files) {
    nodes[file] = {
      path: file,
      dependencies: sortUnique(depSets[file]),
      dependents: sortUnique(dependentSets[file]),
      externalDependencies: sortUnique(externalSets[file]),
      unresolvedImports: sortUnique(unresolvedSets[file]),
    };
  }

  const circularDependencies = findCircularDependencies(nodes);

  return {
    rootDir: rootDirAbs,
    files,
    nodes,
    edges,
    errors,
    summary: {
      totalFiles: files.length,
      totalEdges: edges.length,
      internalEdges,
      externalEdges,
      unresolvedEdges,
      circularDependencies,
    },
  };
}

export function formatDependencyGraph(graph: DependencyGraph): string {
  const lines: string[] = [
    `Dependency Graph: ${graph.rootDir}`,
    `Files: ${graph.summary.totalFiles} | Edges: ${graph.summary.totalEdges} ` +
      `(internal: ${graph.summary.internalEdges}, external: ${graph.summary.externalEdges}, unresolved: ${graph.summary.unresolvedEdges})`,
    "",
  ];

  for (const file of graph.files) {
    const node = graph.nodes[file];
    lines.push(file);
    if (node.dependencies.length > 0) {
      lines.push(`  depends on: ${node.dependencies.join(", ")}`);
    }
    if (node.dependents.length > 0) {
      lines.push(`  used by:    ${node.dependents.join(", ")}`);
    }
    if (node.externalDependencies.length > 0) {
      lines.push(`  external:   ${node.externalDependencies.join(", ")}`);
    }
    if (node.unresolvedImports.length > 0) {
      lines.push(`  unresolved: ${node.unresolvedImports.join(", ")}`);
    }
  }

  if (graph.summary.circularDependencies.length > 0) {
    lines.push("", "Circular dependencies:");
    for (const cycle of graph.summary.circularDependencies) {
      lines.push(`  - ${cycle.join(" -> ")}`);
    }
  }

  if (graph.errors.length > 0) {
    lines.push("", `Errors / diagnostics (${graph.errors.length}):`);
    for (const err of graph.errors) {
      const location = err.filePath ? `[${err.filePath}] ` : "";
      lines.push(`  - (${err.stage}) ${location}${err.message}`);
    }
  }

  return lines.join("\n");
}
