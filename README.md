# BlastRadius

**BlastRadius** is a Vercel-ready developer tool that analyzes JavaScript and TypeScript codebases by combining **static source-code dependency analysis** with **Git commit co-change history**. Paste any **public GitHub repository URL** (or use **local path mode** during local development) to understand what depends on a file, detect circular dependencies and unresolved imports, and surface pairs of files that frequently change together — including potential hidden coupling where no direct import exists.

---

## Problem Statement & Motivation

In real-world JS/TS codebases, static `import` statements only tell part of the story. Modifying a single file can affect:

- **Explicitly linked files** (direct and transitive dependents via imports and re-exports).
- **Implicitly linked files** (files with no direct import between them that repeatedly change together in Git commits — such as source files and tests, API implementations and `.d.ts` declarations, or source and documentation updates).

BlastRadius puts both signals side by side in a single web dashboard and standalone CLI scripts, while keeping structural facts strictly separated from historical correlations.

---

## How BlastRadius Works

BlastRadius supports two input modes through one server-side endpoint (`POST /api/analyze`):

- **Public GitHub URL mode (primary — works on Vercel):** Validates the GitHub URL, checks repository metadata and size via the GitHub REST API, downloads the `.tar.gz` source archive, safely extracts only supported JS/TS files into temporary storage using Node's built-in `node:zlib` (no `git` or `tar` binaries needed), runs the dependency engine, fetches recent non-merge commits via the GitHub REST API, and cleans up temp files in `finally`.
- **Local Path mode (local development only):** Automatically available when `VERCEL !== "1"` (or `BLASTRADIUS_ALLOW_LOCAL=true`), scanning local folders and running local `git log --no-merges` via `execFileSync`.

### 1. Structural Dependency Analysis (`src/parser/` + `src/dependency/`)
- Scans `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, and `.cjs` files (skipping declaration files `.d.ts`/`.d.mts`/`.d.cts`, symlinks, and common build/cache directories such as `node_modules`, `.git`, `.next`, `dist`, `build`, `out`, `coverage`, and `.turbo`).
- Uses the **TypeScript Compiler AST API** (`typescript` `ts.createSourceFile`) to extract:
  - ES `import` declarations (including type-only imports)
  - Re-exports (`export ... from`, including type-only)
  - Static dynamic `import("...")` calls
  - CommonJS `require("...")` and `import x = require("...")`
- Resolves relative specifiers (exact match, TypeScript ESM remapping like `.js` → `.ts`, extensionless imports, and directory barrel `index.*` files) while keeping paths inside the target project root.
- Classifies non-relative specifiers as `external` and missing or non-JS/TS relative targets as `unresolved`.
- Builds outgoing `dependencies`, reverse `dependents`, and detects deduplicated **circular dependencies** via DFS.

### 2. Git Historical Co-Change Analysis (`src/git/`)
- **GitHub REST API (`src/git/githubAnalyzer.ts`):** Lists recent non-merge commits (`parents.length <= 1`), fetches changed files in bounded parallel batches, respects rate limits and execution timeouts, and handles empty repos (`409`), private/missing repos (`403`/`404`), oversized repos (`413`), and rate limits (`429`).
- **Local Git CLI (`src/git/gitHistoryAnalyzer.ts`):** Runs `git log --no-merges` via `execFileSync` (argument arrays, no shell interpolation).
- Both paths **reuse the exact same `computeCoChangePairs()` logic** to skip noisy bulk commits exceeding `maxFilesPerCommit` (default: `20`) and compute:
  - `sharedCommits` — number of analyzed commits touching both files
  - `coChangeFrequency` — Jaccard similarity: `sharedCommits / (fileACommits + fileBCommits - sharedCommits)`
  - `fileACommitRatio` & `fileBCommitRatio` — conditional ratios (`P(B | A)` and `P(A | B)`)
  - `sampleCommits` — recent commit hashes, dates, and subjects as evidence

### 3. Combined Impact Analysis & Pair-Aware Heuristic Classification (`src/impact/`)
- Joins the dependency graph and Git co-change report into per-file and pair-level views:
  - **Transitive blast radius** — BFS over reverse `dependents` to list downstream files that depend on a selected file.
  - **Structural vs. Historical separation** — Clearly distinguishes direct imports (`Structural`), recurring co-changes without direct imports (`Hidden Coupling`), and pairs supported by both signals (`Structural + Historical`).
  - **Data-quality gating** — Requires at least **2 shared non-merge commits** to promote a pair into default hidden-coupling findings, flags repositories with fewer than **5 analyzed commits** as insufficient/limited history, and keeps all single-commit pairs accessible in a separate **Raw Data** view labeled as weak evidence.
  - **Pair-aware heuristic classification** — Evaluates **both** files' paths and extensions to label each pair into one of **9 categories**:
    1. `API / Type Declarations`
    2. `Source ↔ Test`
    3. `Source ↔ Documentation`
    4. `Test ↔ Documentation`
    5. `Source ↔ Source`
    6. `Documentation ↔ Documentation`
    7. `Dependency Management`
    8. `CI / Build / Release`
    9. `Other / Unclassified`

> **Important Note on Correlation vs. Causation**
>
> Co-change indicates **historical correlation, not causation**. Files committed together may reflect initial setup commits, bulk formatting/refactors, release chores, or unrelated work done in the same commit. Similarly, category labels are inferred heuristically from both files' paths and extensions and do **not** prove functional coupling.

---

## Key Features & Dashboard Capabilities

- **Public GitHub URL Analysis (Vercel-ready):** Paste any public `https://github.com/owner/repo` (or `/tree/<branch>`) URL with instant client-side validation and live API quota readout.
- **Local Dev Mode Switch:** Automatically exposes a `GitHub URL | Local Path (Dev)` toggle with local presets when running locally (`VERCEL !== "1"`).
- **Server-Side Execution & Safe Archives:** Pure Node.js `.tar.gz` extraction with zip-slip path-traversal blocking, symlink skipping, uncompressed/extracted byte limits, file-count limits, and guaranteed temporary-directory cleanup.
- **Optional Git Filters:** Configure `maxCommits` (up to `40` unauthenticated / `100` with `GITHUB_TOKEN` for GitHub mode, `1–2000` locally), `maxFilesPerCommit` (2–200), and `minSharedCommits` (1–50).
- **Live Metric Overview:** Displays files analyzed, internal dependencies, external dependencies, unresolved imports, meaningful co-change pairs (≥2 shared commits, noting raw weak pairs when present), and circular dependencies.
- **Insufficient-History Warnings:** Surfaces clear warnings when a repo has 0, 1, or 2–4 analyzed commits, with a shortcut straight to the **Raw Data** view.
- **Dependency Explorer & Impact View:** Searchable/filterable file list (`All`, `Co-changes`, `In Cycle`, `Unresolved`) and detailed per-file panel showing transitive blast radius, direct imports/dependents with `line:col` AST evidence, external packages, unresolved imports, and recurring co-change partners.
- **Co-Change Pairs Table:** Filter by relationship view (`Hidden Coupling`, `Meaningful All`, `Structural + Historical`, `Both in JS/TS Graph`, `Raw Data (incl. 1-commit)`) and by all **9 pair-aware heuristic categories**, with expandable commit and structural evidence.
- **Cycles & Issues View:** Displays circular dependency chains, an unresolved imports table (source file, specifier, import kind, location), and any scan/read/parse diagnostics.
- **Robust UI States:** Handles loading skeletons, empty states, API validation/rate-limit errors, truncation notices, stale-result clearing on failure, and non-Git directories cleanly.

---

## Technology Stack

Verified against `package.json`:

| Layer | Technology | Version |
| :--- | :--- | :--- |
| Framework | Next.js (App Router, Turbopack) | `16.5.3` |
| UI Library | React / React DOM | `19.3.1` |
| Language | TypeScript (strict mode, runtime AST parser) | `^5` (`5.9.3` installed) |
| Styling | Tailwind CSS + `@tailwindcss/turbopack` | `4.3.3` |
| Linting | ESLint + `eslint-config-next` | `^10` / `16.5.3` |
| Archive / API / Runtime | Node.js built-ins (`node:zlib`, `node:fs`, `node:os`, `node:path`, `node:child_process`, `node:module`, `node:test`) + native `fetch` | Zero extra runtime packages |

---

## Architecture & Project Structure

Analysis modules are intentionally kept framework-agnostic (no React or Next.js imports) and decoupled from UI components:

```text
BlastRadius/
├── scripts/
│   ├── register-ts.mjs          # Node module hook for running src/*.ts directly
│   ├── analyze-deps.mjs         # Standalone CLI for local dependency analysis
│   └── analyze-git.mjs          # Standalone CLI for local Git history analysis
├── src/
│   ├── app/
│   │   ├── api/analyze/
│   │   │   └── route.ts         # GET (mode/limits/presets) & POST (GitHub + local API)
│   │   ├── globals.css          # Dark theme & Tailwind v4 CSS variables
│   │   ├── layout.tsx           # Root layout & metadata
│   │   └── page.tsx             # Dashboard route
│   ├── components/              # Presentational React UI components
│   │   ├── BlastRadiusDashboard.tsx
│   │   ├── CoChangeTable.tsx
│   │   ├── CyclesAndIssuesPanel.tsx
│   │   ├── FileExplorer.tsx
│   │   └── MetricCard.tsx
│   ├── dependency/              # Relative path resolver & graph builder
│   │   ├── graphBuilder.ts
│   │   └── resolver.ts
│   ├── engine/                  # Orchestration entrypoints
│   │   ├── analyzeDependencies.ts
│   │   └── analyzeGitHistory.ts
│   ├── git/                     # GitHub URL/API/tarball + local Git CLI analyzers
│   │   ├── githubAnalyzer.ts
│   │   ├── githubUrl.ts
│   │   ├── gitHistoryAnalyzer.ts
│   │   └── tarExtractor.ts
│   ├── impact/                  # Report combiner & pair-aware classifier
│   │   ├── impactReport.ts
│   │   └── relationshipClassifier.ts
│   ├── parser/                  # TypeScript AST import extractor
│   │   └── sourceParser.ts
│   └── types/                   # Shared TypeScript interfaces
│       ├── dependency.ts
│       ├── git.ts
│       └── report.ts
└── tests/
    ├── fixtures/sample-project/ # Small JS/TS/TSX/MJS fixture project
    ├── dependency-analysis.test.mjs
    ├── git-history.test.mjs
    ├── github-analysis.test.mjs
    ├── impact-report.test.mjs
    └── relationship-classifier.test.mjs
```

> **Path alias:** `@/*` maps to `./src/*` in `tsconfig.json`.

---

## Installation & Setup

### Prerequisites
- **Node.js** `22.18+` (or `24.x`, developed and verified on Node `v24.12.0` — required for running `.ts` CLI scripts and tests directly via Node type-stripping without extra packages)
- **npm** `10+`
- **Git** (only required for local repository history analysis; **not** required for GitHub URL mode or Vercel)

### General Environments (macOS / Linux / WSL)
```bash
git clone https://github.com/DeepakPai7/BlastRadius.git
cd BlastRadius
npm install
```

### Windows (PowerShell)
```powershell
git clone https://github.com/DeepakPai7/BlastRadius.git
cd BlastRadius
npm install
```

### Environment Variables (All Optional)
| Variable | Purpose |
| :--- | :--- |
| `GITHUB_TOKEN` | **Recommended on Vercel.** Server-side fine-grained public read-only GitHub token (never use `NEXT_PUBLIC_`). Raises GitHub REST API limits from `60 req/hr` to `5,000 req/hr` and unlocks up to `100` commits per analysis. |
| `BLASTRADIUS_ALLOWED_ROOT` | Restricts local filesystem mode to repositories inside a single parent directory. |
| `BLASTRADIUS_ALLOW_LOCAL` | Set to `"true"` to explicitly enable local path mode in environments where `VERCEL=1` (disabled by default on Vercel). |

---

## Deploying to Vercel

1. Push this repository to GitHub.
2. Import the project in [Vercel](https://vercel.com/) with default Next.js settings.
3. *(Recommended)* Add **`GITHUB_TOKEN`** under **Project Settings → Environment Variables** (server-side only).
4. Deploy — `src/app/api/analyze/route.ts` runs on the Node.js runtime (`maxDuration = 60`) with `typescript` listed in `dependencies` and `serverExternalPackages: ["typescript"]` in `next.config.ts`. Local filesystem mode is automatically disabled when `VERCEL=1`.

---

## Running the Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

To run the production build locally:

```bash
npm run build
npm run start
```

---

## Running Local Analysis from the CLI

Both core engines can be run independently against local folders without starting Next.js.

### Dependency Analysis (`scripts/analyze-deps.mjs`)
```bash
# Analyze the built-in sample fixture project (text output)
node scripts/analyze-deps.mjs

# Analyze a specific directory
node scripts/analyze-deps.mjs path/to/project

# Output structured JSON
node scripts/analyze-deps.mjs src --json

# Exclude type-only imports and re-exports
node scripts/analyze-deps.mjs tests/fixtures/sample-project --no-type-only
```

### Git History Analysis (`scripts/analyze-git.mjs`)
```bash
# Analyze the current repository (default: ".")
node scripts/analyze-git.mjs

# Analyze a local Git repository with noise filters
node scripts/analyze-git.mjs path/to/git-repo --max-commits=500 --max-files=20 --min-shared=2

# Output structured JSON
node scripts/analyze-git.mjs path/to/git-repo --json
```

> **Note:** When running the CLI or tests directly, Node may print a harmless `MODULE_TYPELESS_PACKAGE_JSON` warning because `package.json` does not set `"type": "module"`.

---

## Running Tests, Lint, Typecheck & Build

`package.json` defines `dev`, `build`, `start`, and `lint`. Run the full verification suite with:

```bash
# Run all 36 unit and integration tests (Node built-in test runner)
node --test tests/dependency-analysis.test.mjs tests/git-history.test.mjs tests/impact-report.test.mjs tests/relationship-classifier.test.mjs tests/github-analysis.test.mjs

# Run ESLint
npm run lint

# Run TypeScript type checking
npx tsc --noEmit

# Build for production
npm run build
```

Test suite breakdown:
- `tests/dependency-analysis.test.mjs` — 10 tests
- `tests/git-history.test.mjs` — 7 tests
- `tests/github-analysis.test.mjs` — 7 tests
- `tests/impact-report.test.mjs` — 5 tests
- `tests/relationship-classifier.test.mjs` — 7 tests

---

## Screenshots

Captured from analyzing the [Axios](https://github.com/axios/axios) repository (`297` JS/TS files, `482` analyzed non-merge commits, `18` large commits skipped) using the updated dashboard and 9 pair-aware heuristic categories. *(Captured via Local Path mode against a local clone of `axios/axios` while unauthenticated GitHub REST quota was temporarily exhausted on the capture IP.)*

### Dashboard Overview & Source Selector
![BlastRadius analyzing Axios showing the GitHub URL and Local Path toggle alongside metric cards for 297 files, 422 internal dependencies, 526 external dependencies, 5 unresolved imports, 794 meaningful co-change pairs, and 0 circular dependencies](docs/screenshots/dashboard-overview.png)

### Dependency Explorer & Per-File Impact Report
![Dependency Explorer showing lib/core/Axios.js with a 60-file transitive blast radius alongside hidden co-change counts per file](docs/screenshots/dependency-explorer.png)

### Co-Change Pairs & Pair-Aware Heuristic Categories
![Co-Change Pairs on Axios filtered to Source ↔ Documentation showing lib/adapters/http.js and PRE_RELEASE_CHANGELOG.md co-changing in 24 commits alongside all 9 pair-aware category filters and sample commit evidence](docs/screenshots/co-change-pairs.png)

### Cycles & Unresolved Imports
![Cycles and Issues tab on Axios showing zero circular dependencies and 5 unresolved non-JS/declaration imports with exact line and column locations](docs/screenshots/cycles-and-issues.png)

---

## Known Limitations

- **GitHub API limits & public repos only:** Without a server-side `GITHUB_TOKEN`, unauthenticated GitHub API requests are capped at `60 req/hr` per IP and `40` commits per analysis (`100` commits with `GITHUB_TOKEN`). User OAuth login for private repositories is not implemented.
- **Serverless size & time limits:** GitHub tarball analysis enforces caps (`50 MB` repo metadata size, `25 MB` compressed download, `100 MB` uncompressed archive, `3,000` extracted JS/TS files, `45s` server deadline).
- **No `tsconfig` path-alias resolution:** Aliased imports (such as `@/*`) and `package.json` `imports`/`exports` maps are currently classified as `external` rather than resolved internally.
- **Non-JS/TS relative imports show as `unresolved`:** Relative imports for assets such as `.css`, `.json`, `.vue`, or `.svg` are outside the supported JS/TS extensions list.
- **Static import specifiers only:** Dynamic `import(...)` and `require(...)` calls are extracted only when passed a static string literal or no-substitution template literal.
- **Subdirectory analysis vs. parent Git root (local mode):** When analyzing a subdirectory inside a larger local Git repo, Git resolves history from the parent repository root, so Git paths are relative to the parent repo.
- **Heuristic co-change & classification:** Co-change scores show correlation rather than causation, and category labels are path/extension heuristics that do not verify functional coupling.
- **Symlinks skipped:** Symbolic links are skipped during both local scanning and tarball extraction.
- **Build tracing warnings:** `next build` emits Turbopack dynamic-filesystem tracing warnings for the local-dev code path in `src/app/api/analyze/route.ts`.

---

## Future Improvements

- Add `tsconfig.json` `paths` / `baseUrl` resolution for alias-heavy TypeScript repos.
- Add optional GitHub OAuth sign-in for private repository access.
- Support optional filtering or recognition of non-JS/TS asset imports (`.css`, `.json`, `.svg`).
- Add interactive dependency graph visualization for exploring clusters and cycles.
- Add `test` and `typecheck` scripts in `package.json`, a `LICENSE`, and a GitHub Actions CI workflow.
- Scope Git history results automatically to the selected subdirectory in local mode.
- Cache analyzed GitHub commit metadata per commit SHA to reduce repeated API calls.
