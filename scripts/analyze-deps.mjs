import "./register-ts.mjs";

const { analyzeDependencies, formatDependencyGraph } = await import(
  "../src/engine/analyzeDependencies.ts"
);

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const noTypeOnly = args.includes("--no-type-only");
const targetDir =
  args.find((arg) => !arg.startsWith("--")) ?? "tests/fixtures/sample-project";

try {
  const graph = analyzeDependencies(targetDir, {
    includeTypeOnly: !noTypeOnly,
  });
  if (asJson) {
    console.log(JSON.stringify(graph, null, 2));
  } else {
    console.log(formatDependencyGraph(graph));
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  process.exit(1);
}
