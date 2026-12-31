import path from "node:path";
import { SUPPORTED_EXTENSIONS } from "../parser/sourceParser";
import type { ResolutionStatus } from "../types/dependency";

const TS_EXTENSION_REMAP: Record<string, readonly string[]> = {
  ".js": [".ts", ".tsx", ".mts", ".cts"],
  ".jsx": [".tsx", ".ts"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
};

export interface ResolutionResult {
  status: ResolutionStatus;
  resolvedPath: string | null;
}

export function toPosixPath(filePath: string): string {
  return filePath.split(path.sep).join("/");
}

export function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  );
}

function toProjectRelativeIfInside(
  candidateAbs: string,
  rootDirAbs: string,
): string | null {
  const rel = path.relative(rootDirAbs, candidateAbs);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    return null;
  }
  return toPosixPath(rel);
}

function getCandidateRelativePaths(
  targetAbs: string,
  rootDirAbs: string,
): string[] {
  const candidates: string[] = [];
  const addCandidate = (absPath: string): void => {
    const rel = toProjectRelativeIfInside(absPath, rootDirAbs);
    if (rel !== null) {
      candidates.push(rel);
    }
  };

  // 1. Exact path match (e.g. "./foo.ts", "./bar.js")
  addCandidate(targetAbs);

  // 2. TypeScript ESM extension remapping (e.g. "./foo.js" -> "./foo.ts")
  const ext = path.extname(targetAbs).toLowerCase();
  const remappedExts = TS_EXTENSION_REMAP[ext];
  if (remappedExts) {
    const withoutExt = targetAbs.slice(0, -ext.length);
    for (const mappedExt of remappedExts) {
      addCandidate(`${withoutExt}${mappedExt}`);
    }
  }

  // 3. Extensionless import (e.g. "./foo" -> "./foo.ts")
  for (const supportedExt of SUPPORTED_EXTENSIONS) {
    addCandidate(`${targetAbs}${supportedExt}`);
  }

  // 4. Directory barrel import (e.g. "./components" -> "./components/index.ts")
  for (const supportedExt of SUPPORTED_EXTENSIONS) {
    addCandidate(path.join(targetAbs, `index${supportedExt}`));
  }

  return candidates;
}

export function resolveImportSpecifier(
  fromFileAbs: string,
  specifier: string,
  rootDirAbs: string,
  existingFiles: Set<string>,
): ResolutionResult {
  if (!isRelativeSpecifier(specifier)) {
    return { status: "external", resolvedPath: null };
  }

  const targetAbs = path.resolve(path.dirname(fromFileAbs), specifier);
  const candidates = getCandidateRelativePaths(targetAbs, rootDirAbs);

  for (const candidate of candidates) {
    if (existingFiles.has(candidate)) {
      return { status: "internal", resolvedPath: candidate };
    }
  }

  return { status: "unresolved", resolvedPath: null };
}
