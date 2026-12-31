import {
  buildDependencyGraph,
  formatDependencyGraph,
} from "../dependency/graphBuilder";
import type { AnalyzeOptions, DependencyGraph } from "../types/dependency";

export function analyzeDependencies(
  rootDir: string,
  options?: AnalyzeOptions,
): DependencyGraph {
  return buildDependencyGraph(rootDir, options);
}

export { formatDependencyGraph };
