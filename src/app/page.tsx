export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-6 py-24">
      <div className="w-full max-w-2xl space-y-6">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500 dark:text-zinc-400">
          Developer Tool · Foundation Setup
        </p>
        <h1 className="text-4xl font-semibold tracking-tight text-zinc-950 sm:text-5xl dark:text-zinc-50">
          BlastRadius
        </h1>
        <p className="max-w-xl text-base leading-7 text-zinc-600 sm:text-lg dark:text-zinc-400">
          Analyze JavaScript and TypeScript codebases to map source-code
          dependencies, inspect Git commit history, and uncover hidden
          relationships between files that frequently change together.
        </p>
      </div>
    </main>
  );
}
