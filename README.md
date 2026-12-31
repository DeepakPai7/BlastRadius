# BlastRadius

**BlastRadius** is a local developer tool that analyzes JavaScript and TypeScript codebases by combining **static source-code dependency analysis** with **Git commit co-change history**. It helps developers understand what depends on a file, detect circular dependencies and unresolved imports, and surface pairs of files that frequently change together — including potential hidden coupling where no direct import exists.

---

## Problem Statement & Motivation

In real-world JS/TS codebases, static `import` statements only tell part of the story. Modifying a single file can affect:

- **Explicitly linked files** (direct and transitive dependents via imports and re-exports).
- **Implicitly linked files** (files with no direct import between them that repeatedly change together in Git commits — such as source files and tests, API implementations and `.d.ts` declarations, or duplicated logic).

BlastRadius puts both signals side by side in a single local web dashboard and standalone CLI scripts, while keeping structural facts strictly separated from historical correlations.

---

## How BlastRadius Works

BlastRadius runs two independent, framework-agnostic analysis engines on the server (or via CLI) and merges their outputs in an impact-reporting layer:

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
- Validates that the target directory is a Git working tree and runs `git log --no-merges` via `node:child_process` (`execFileSync` with argument arrays — no shell interpolation).
- Excludes merge commits and skips noisy bulk commits exceeding `maxFilesPerCommit` (default: `20`) to reduce accidental pairings.
- Counts commits per file and pairs changed in the same commit, reporting:
  - `sharedCommits` — number of analyzed commits touching both files
  - `coChangeFrequency` — Jaccard similarity: `sharedCommits / (fileACommits + fileBCommits - sharedCommits)`
  - `fileACommitRatio` & `fileBCommitRatio` — conditional ratios (`P(B | A)` and `P(A | B)`)
  - `sampleCommits` — recent commit hashes, dates, and subjects as evidence
- Handles empty valid Git repositories (0 commits) and invalid/non-Git directories gracefully.

### 3. Combined Impact Analysis & Heuristic Classification (`src/impact/`)
- Joins the dependency graph and Git co-change report into per-file and pair-level views:
  - **Transitive blast radius** — BFS over reverse `dependents` to list downstream files that depend on a selected file.
  - **Structural vs. Historical separation** — Clearly distinguishes direct imports (`Structural`), recurring co-changes without direct imports (`Hidden Coupling`), and pairs supported by both signals (`Structural + Historical`).
  - **Data-quality gating** — Requires at least **2 shared non-merge commits** to promote a pair into default hidden-coupling findings, flags repositories with fewer than **5 analyzed commits** as insufficient/limited history, and keeps all single-commit pairs accessible in a separate **Raw Data** view labeled as weak evidence.
  - **Heuristic pair classification** — Labels each co-change pair from file paths and extensions into one of six categories:
    1. `API / Type Declarations`
    2. `Source ↔ Test`
    3. `Dependency Management`
    4. `Documentation`
    5. `CI / Build / Release`
    6. `Other / Unclassified`

> **Important Note on Correlation vs. Causation**
>
> Co-change indicates **historical correlation, not causation**. Files committed together may reflect initial setup commits, bulk formatting/refactors, release chores, or unrelated work done in the same commit. Similarly, category labels are inferred heuristically from file paths and extensions and do **not** prove functional coupling.

---

## Key Features & Dashboard Capabilities

- **Local Repository Analysis:** Analyze any local project directory via quick presets (`BlastRadius (this repo)`, `Sample Fixture Project`, `BlastRadius src/`) or manual path input.
- **Server-Side Execution:** All filesystem access and Git commands run strictly inside the Node.js Route Handler (`POST /api/analyze`); nothing runs in the browser.
- **Optional Git Filters:** Configure `maxCommits` (1–2000), `maxFilesPerCommit` (2–200), and `minSharedCommits` (1–50).
- **Live Metric Overview:** Displays files analyzed, internal dependencies, external dependencies, unresolved imports, meaningful co-change pairs (≥2 shared commits, noting raw weak pairs when present), and circular dependencies.
- **Insufficient-History Warnings:** Surfaces clear warnings when a repo has 0, 1, or 2–4 analyzed commits, with a shortcut straight to the **Raw Data** view.
- **Dependency Explorer & Impact View:** Searchable/filterable file list (`All`, `Co-changes`, `In Cycle`, `Unresolved`) and detailed per-file panel showing transitive blast radius, direct imports/dependents with `line:col` AST evidence, external packages, unresolved imports, and recurring co-change partners.
- **Co-Change Pairs Table:** Filter by relationship view (`Hidden Coupling`, `Meaningful All`, `Structural + Historical`, `Both in JS/TS Graph`, `Raw Data (incl. 1-commit)`) and by heuristic category (`All` + all 6 categories), with expandable commit and structural evidence.
- **Cycles & Issues View:** Displays circular dependency chains, an unresolved imports table (source file, specifier, import kind, location), and any scan/read/parse diagnostics.
- **Robust UI States:** Handles loading skeletons, empty states, API validation errors, stale-result clearing on failure, and non-Git directories cleanly.

---

## Technology Stack

Verified against `package.json`:

| Layer | Technology | Version |
| :--- | :--- | :--- |
| Framework | Next.js (App Router, Turbopack) | `16.5.3` |
| UI Library | React / React DOM | `19.3.1` |
| Language | TypeScript (strict mode) | `^5` (`5.9.3` installed) |
| Styling | Tailwind CSS + `@tailwindcss/turbopack` | `4.3.3` |
| Linting | ESLint + `eslint-config-next` | `^10` / `16.5.3` |
| Parsing & Runtime | TypeScript Compiler AST API + Node.js built-ins (`node:fs`, `node:path`, `node:child_process`, `node:module`, `node:test`) | Zero extra runtime packages |

---

## Architecture & Project Structure

Analysis modules are intentionally kept framework-agnostic (no React or Next.js imports) and decoupled from UI components:

```text
BlastRadius/
├── scripts/
│   ├── register-ts.mjs          # Node module hook for running src/*.ts directly
│   ├── analyze-deps.mjs         # Standalone CLI for dependency analysis
│   └── analyze-git.mjs          # Standalone CLI for Git history analysis
├── src/
│   ├── app/
│   │   ├── api/analyze/
│   │   │   └── route.ts         # GET (presets) & POST (server-side analysis API)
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
│   ├── git/                     # Git log parser & co-change calculator
│   │   └── gitHistoryAnalyzer.ts
│   ├── impact/                  # Report combiner & heuristic classifier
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
    ├── impact-report.test.mjs
    └── relationship-classifier.test.mjs
```

> **Path alias:** `@/*` maps to `./src/*` in `tsconfig.json`.

---

## Installation & Setup

### Prerequisites
- **Node.js** `22.18+` (or `24.x`, developed and verified on Node `v24.12.0` — required for running `.ts` CLI scripts and tests directly via Node type-stripping without extra packages)
- **npm** `10+`
- **Git** installed and available on your `PATH` (for Git history analysis)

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

### Optional Server Path Restriction
If you want to restrict `/api/analyze` to repositories inside a single parent directory, set `BLASTRADIUS_ALLOWED_ROOT` before starting the server:

- **macOS / Linux / WSL:** `BLASTRADIUS_ALLOWED_ROOT=/path/to/repos npm run dev`
- **Windows (PowerShell):** `$env:BLASTRADIUS_ALLOWED_ROOT = "C:\path\to\repos"; npm run dev`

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

## Running Analysis from the CLI

Both core engines can be run independently from the terminal without starting Next.js.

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
# Run all 29 unit and integration tests (Node built-in test runner)
node --test tests/dependency-analysis.test.mjs tests/git-history.test.mjs tests/impact-report.test.mjs tests/relationship-classifier.test.mjs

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
- `tests/impact-report.test.mjs` — 5 tests
- `tests/relationship-classifier.test.mjs` — 7 tests

---

## Screenshots

Captured from a real local analysis of the [Axios](https://github.com/axios/axios) repository (297 JS/TS files, 482 analyzed non-merge commits, 18 large commits skipped).

### Dashboard Overview & Repository Selector
![BlastRadius analyzing Axios with metric cards for 297 files, 422 internal dependencies, 526 external dependencies, 5 unresolved imports, 794 meaningful co-change pairs, and 0 circular dependencies](docs/screenshots/dashboard-overview.png)

### Dependency Explorer & Per-File Impact Report
![Dependency Explorer showing lib/core/Axios.js with a 60-file transitive blast radius alongside hidden co-change counts per file](docs/screenshots/dependency-explorer.png)

### Co-Change Pairs & Heuristic Category Filters
![Co-Change Pairs on Axios showing index.d.cts and index.d.ts co-changing in 34 commits (89.5% frequency) with heuristic category filters and sample commit evidence](docs/screenshots/co-change-pairs.png)

### Cycles & Unresolved Imports
![Cycles and Issues tab on Axios showing zero circular dependencies and 5 unresolved non-JS/declaration imports with exact line and column locations](docs/screenshots/cycles-and-issues.png)

---

## Known Limitations

- **Local repository paths only:** BlastRadius analyzes local directories on the machine running the Next.js server. Remote GitHub URL cloning/analysis and cloud-hosted multi-tenant deployment are **not** implemented.
- **No `tsconfig` path-alias resolution:** Aliased imports (such as `@/*`) and `package.json` `imports`/`exports` maps are currently classified as `external` rather than resolved internally.
- **Non-JS/TS relative imports show as `unresolved`:** Relative imports for assets such as `.css`, `.json`, or `.svg` are outside the supported JS/TS extensions list (for example, `./globals.css` in `src/app/layout.tsx`).
- **Static import specifiers only:** Dynamic `import(...)` and `require(...)` calls are extracted only when passed a static string literal or no-substitution template literal.
- **Subdirectory analysis vs. parent Git root:** When analyzing a subdirectory inside a larger Git repo (such as `tests/fixtures/sample-project` or `src/`), Git resolves history from the parent repository root, so Git file paths are relative to the parent repo rather than the analyzed subdirectory.
- **Heuristic co-change & classification:** Co-change scores show correlation rather than causation, and category labels are path/extension heuristics that do not verify functional coupling.
- **Symlinks skipped:** Symbolic links are skipped during file scanning to prevent infinite recursion.
- **Development dependency note:** `typescript` is currently listed in `devDependencies`. It is available in local dev, test, and build environments, and would need to move to `dependencies` if packaged without dev dependencies.
- **Build tracing warnings:** `next build` emits Turbopack dynamic-filesystem tracing warnings for `src/app/api/analyze/route.ts` because the API accepts user-supplied local paths.

---

## Future Improvements

- Add `tsconfig.json` `paths` / `baseUrl` resolution for alias-heavy TypeScript repos.
- Support optional filtering or recognition of non-JS/TS asset imports (`.css`, `.json`, `.svg`).
- Add interactive dependency graph visualization for exploring clusters and cycles.
- Add `test` and `typecheck` scripts in `package.json`, a `LICENSE`, and a GitHub Actions CI workflow.
- Scope Git history results automatically to the selected subdirectory when analyzing a folder inside a monorepo.
- Support asynchronous/incremental scanning for very large repositories (for example, switching cycle detection to Tarjan's SCC algorithm).
- Add exportable Markdown/JSON impact reports for pull-request reviews.
