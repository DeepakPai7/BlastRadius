import "./register-ts.mjs";

const { analyzeGitHistory, formatGitHistoryAnalysis } = await import(
  "../src/engine/analyzeGitHistory.ts"
);

const args = process.argv.slice(2);
const asJson = args.includes("--json");

function getNumericFlag(name) {
  const prefix = `${name}=`;
  const match = args.find((arg) => arg.startsWith(prefix));
  if (!match) {
    return undefined;
  }
  return Number(match.slice(prefix.length));
}

const repoPath = args.find((arg) => !arg.startsWith("--")) ?? ".";

try {
  const result = analyzeGitHistory(repoPath, {
    maxCommits: getNumericFlag("--max-commits"),
    maxFilesPerCommit: getNumericFlag("--max-files"),
    minSharedCommits: getNumericFlag("--min-shared"),
  });

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatGitHistoryAnalysis(result));
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  process.exit(1);
}
