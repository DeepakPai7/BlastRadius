# BlastRadius

Developer tool for analyzing JavaScript/TypeScript codebases, source-code dependencies, Git commit history, and hidden co-change relationships between files.

> **Status:** Project foundation only. No analysis functionality has been implemented yet.

## Tech Stack

- [Next.js](https://nextjs.org/) (App Router)
- TypeScript (strict mode)
- Tailwind CSS
- ESLint
- Import alias: `@/*` -> `./src/*`

## Project Structure

```text
src/
├── app/          # Next.js App Router pages, layouts, and styles
├── components/   # Reusable React UI components (no business logic)
├── engine/       # Orchestration layer connecting analysis modules
├── parser/       # JS/TS source parsing (imports, exports, syntax)
├── dependency/   # Source-code dependency graph construction and traversal
├── git/          # Git commit history extraction and co-change mining
├── impact/       # Blast radius calculation and hidden relationship detection
└── types/        # Shared TypeScript interfaces and domain types
tests/            # Unit and integration tests (test runner not chosen yet)
```

## Getting Started

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available Scripts

- `npm run dev` — Start the development server
- `npm run build` — Create a production build
- `npm run start` — Start the production server
- `npm run lint` — Run ESLint
