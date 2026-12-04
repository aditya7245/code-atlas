# AGENTS.md - CodeAtlas Engineering & Anti-Slop Design Constitution

Status: binding for all contributors and coding agents.
Scope: every file, commit, test, UI screen, and release artifact in this repository.

CodeAtlas is a local-first Git Codebase Architecture, Dependency & Hotspot Visualizer. It runs as a Node.js CLI and local web UI. It reads a Git repository on the user's machine and turns source structure, dependency relationships, and change history into deterministic, inspectable metrics and interactive graphs.

## 0. Project Charter

### 0.1 Flagship standard

CodeAtlas is a multi-year, solo-maintained flagship engineering project and a primary portfolio artifact. It must stand apart from AI-wrapper demos and toy visualizations through deterministic systems engineering: explicit data models, deliberate algorithm and data-structure choices, reproducible performance benchmarks, careful failure handling, and honest trade-offs.

Non-negotiable standards:

- Build real analysis. No mocked screens, invented numbers, decorative charts, or placeholder data presented as results.
- Prefer simple, inspectable mechanisms over clever abstractions. Every abstraction must earn its place.
- Every performance claim has a reproducible benchmark, a recorded environment, and a stated budget.
- Every non-obvious design trade-off is written down with the alternatives that were rejected.
- A feature is not done because it looks impressive. It is done when it is correct, deterministic, tested, documented, and explainable.
- No scope creep into cloud services, AI-generated summaries, telemetry, or paid integrations. See section 0.3.

### 0.2 Explain-and-defend standard

The maintainer must be able to explain and defend any part of the codebase in a technical interview without hand-waving. For every module, `docs/ARCHITECTURE.md` records the data model, algorithm, complexity, edge cases, failure modes, and trade-offs. `docs/DECISIONS.md` records why the design is the way it is and what was rejected.

Before a module is considered done, the maintainer must be able to answer:

- What are the exact input and output types, and what are their invariants?
- Which data structures are used, and why those rather than the obvious alternative?
- What are the time and space complexity, including worst cases?
- What happens with empty, malformed, huge, binary, or adversarial input?
- What are the failure modes, and how does the system degrade?
- Which alternatives were rejected, and what would make us revisit the decision?
- How is determinism guaranteed and tested?
- What is measured, what is not measured, and what is explicitly not claimed?

Rule: if a module cannot be explained in those terms, it is not ready to ship.

### 0.3 Cost and scope discipline (₹0 / $0)

CodeAtlas is designed to cost nothing to build, run, test, or distribute. The budget is ₹0 / $0.

- No paid APIs, cloud services, hosted databases, paid CI, telemetry vendors, or license fees.
- Runtime dependencies: none. Development dependencies: none unless an ADR proves they materially improve reliability and cannot be replaced by `node:test`.
- All analysis runs locally on the user's machine. The only network access is an explicit, user-initiated export or a manual public-repository clone for a case study.
- Extensions live in `ROADMAP.md` and `docs/` as modular, deterministic, tested units. They must not require a paid service to be useful.
- If a proposed feature requires money, a vendor account, or a network service, redesign it or defer it with an ADR. Do not quietly add a cost.

Out of scope unless an ADR changes it: cloud sync, user accounts, authentication, multi-tenant hosting, telemetry, AI-generated summaries, paid APIs, plugin marketplaces, remote fonts, and CDN assets.

### 0.4 Documentation map and update obligations

| Document | Role | Update rule |
| --- | --- | --- |
| `AGENTS.md` | Binding engineering and visual constitution. | Update when a rule or boundary changes. |
| `ROADMAP.md` | Sequenced execution plan and zero-cost extension program. | Update checkboxes only when acceptance criteria are demonstrably met. |
| `docs/ARCHITECTURE.md` | Conceptual architecture: data flow, modules, data models, algorithms, invariants, failure modes, budgets. | Update in the same commit as any behavior or contract change. Not a changelog. |
| `docs/DECISIONS.md` | Architecture decision records with context, alternatives, and consequences. | Add an ADR for every non-obvious or hard-to-reverse decision. |
| `src/**/README.md` | Module-local responsibilities and constraints. | Update when the module's contract changes. |

Documentation is part of the product, not an afterthought. A milestone commit that changes behavior without updating the architecture and decision records is incomplete.

## 1. Architecture

### 1.1 Layer boundaries

```text
bin/cli.js
  -> src/cli/                 Local CLI and zero-bloat HTTP/WebSocket server
       -> src/core/           Core Analysis Engine
            scanner/          repository/file discovery and LOC/complexity profiling
            git-miner/        commit churn, hotspots, temporal coupling, bus factor
            parser/           multi-language AST/import and symbol extraction
            graph/            dependency graph, cycles, blast radius, layout data
            metrics/          aggregation, normalization, scoring
  -> src/web/                 Frontend Visualizer (Canvas/SVG, command palette)
```

Dependency rule: `web -> cli API -> core`. Never import upward. `src/core` must not import from `src/cli` or `src/web`.

### 1.2 Core Analysis Engine

- Owns all repository analysis.
- File and Git I/O is confined to explicit adapters in `scanner` and `git-miner`.
- `parser`, `graph`, and `metrics` are pure where practical: same input must produce byte-identical output.
- No ambient global state, no wall-clock reads, no unseeded randomness, no network access.
- Public functions accept plain data and return plain data. No hidden caching that changes results.
- Deterministic ordering everywhere: sort paths, symbols, edges, and contributors with explicit, documented comparators.

### 1.3 Local CLI / Server

- Node.js built-ins only. No runtime dependencies unless an ADR in `docs/DECISIONS.md` justifies one.
- Default bind address is `127.0.0.1`; never expose the repository or API to the network by default.
- Static file serving must reject path traversal, null bytes, and symlink escapes.
- API responses are JSON with stable versioned shapes. Errors use stable codes and non-zero CLI exit codes.
- The server is a local development tool, not a multi-tenant service. Do not add authentication theater or cloud assumptions.
- WebSocket is reserved for live updates and time-travel state; it must degrade cleanly when unavailable.

### 1.4 Frontend Visualizer

- High-FPS HTML5 Canvas for large graphs; SVG only where DOM semantics and accessibility require it.
- Keyboard-first. `Ctrl+K` / `Cmd+K` opens fuzzy file and symbol search. All primary actions have keyboard paths.
- The UI consumes the local API only. No CDN assets, remote fonts, analytics, or telemetry.
- Rendering must remain responsive at 10,000+ files. Use viewport culling, level-of-detail, and incremental layout.
- Every visible metric is computed from the current repository state. No demo data, mock numbers, or decorative charts.

### 1.5 Folder map

```text
bin/                  executable CLI entry point
src/core/             deterministic analysis engine
src/cli/              command runner and local server
src/web/              frontend visualizer
test/                 node:test suites and fixture repositories
docs/                 architecture, decisions, and case studies
src/extensions/       zero-cost extensions (planned: diff, boundary, SARIF)
```

Dependency rule: `web -> cli API -> core`. Never import upward. `src/core` must not import from `src/cli` or `src/web`. Extensions under `src/extensions/` may depend on `src/core` and `src/cli`, but `src/core` must never import an extension.

### 1.6 Extension seams

Zero-cost extensions are separate modules behind stable interfaces. They consume versioned analysis output and never fork or duplicate core algorithms.

- E1 PR / diff impact summaries: diff adapter, impact closure, summary renderer.
- E2 architecture boundary rules: declarative rule schema, evaluator, violation reporter.
- E3 SARIF 2.1.0 output: diagnostic normalization, SARIF builder, serializer.
- E4 benchmark fixtures: deterministic generator, benchmark harness, budget checks.
- E5 open-source / real-repository case studies: pinned manifest, reproduction commands, report template.

Extension rules:

- Consume `AnalysisResult` / `MetricsReport` through their versioned shapes. Do not reach into private module state.
- Deterministic: same input and configuration must produce byte-identical output.
- Tested: every extension has unit tests and at least one fixture-based integration test.
- Zero cost: no paid service, no network dependency at runtime, no runtime dependency.
- Degrade cleanly: if an extension cannot run (for example, Git is unavailable), report a stable error and leave the core analysis usable.
- The detailed plan, acceptance criteria, and sequencing live in `ROADMAP.md` under "Zero-Cost Extension Program". The architectural seams live in `docs/ARCHITECTURE.md` section 11.

## 2. Anti-Slop Visual Rules

### 2.1 Palette

Dark is the default. Light is a first-class mode, not an afterthought.

```css
:root[data-theme="dark"] {
  --surface-0: #0A0A0B;
  --surface-1: #111113;
  --surface-2: #18181B;
  --text-primary: #F4F4F5;
  --text-secondary: #A1A1AA;
  --text-tertiary: #71717A;
  --border: #27272A;
  --border-strong: #3F3F46;
  --inverse: #FAFAFA;
}

:root[data-theme="light"] {
  --surface-0: #FAFAFA;
  --surface-1: #F4F4F5;
  --surface-2: #E4E4E7;
  --text-primary: #09090B;
  --text-secondary: #52525B;
  --text-tertiary: #71717A;
  --border: #D4D4D8;
  --border-strong: #A1A1AA;
  --inverse: #09090B;
}
```

- Strict monochrome slate. No purple, neon, rainbow, or decorative gradients.
- Graph encoding uses size, position, and a restrained slate opacity ramp. Do not introduce a second hue for decoration.
- Elevation comes from surface steps and crisp 1px borders, not glow, glassmorphism, or heavy drop shadows.
- Status and risk must remain legible without relying on color alone.

### 2.2 Typography and density

- UI sans stack: `ui-sans-serif, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`.
- Metrics and code stack: `ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace`.
- All numeric metrics use `font-variant-numeric: tabular-nums`.
- Prefer compact, aligned tables and inspectors over cards with large empty padding.
- Text hierarchy: clear primary/secondary/tertiary roles. No all-caps body copy, no letter-spaced marketing headlines.

### 2.3 Prohibited visual patterns

- Zero unprompted emojis in UI, documentation, commit messages, or release notes.
- Zero marketing fluff, hype language, fake testimonials, or aspirational feature claims.
- Zero gradient meshes, neon glow, glass panels, animated background blobs, or decorative particles.
- Zero placeholder screens that pretend to contain data. Loading, empty, and error states must be explicit and useful.
- Zero unexplained numbers. Every metric has a label, unit, source, and, where relevant, a tooltip or inspector explanation.
- Zero unlabeled chart axes, ambiguous colors, or truncated values without an accessible full value.

### 2.4 Motion and accessibility

- Motion is functional only: state changes, focus movement, and data transitions.
- Respect `prefers-reduced-motion`; provide an instant mode.
- Maintain visible focus rings, keyboard operability, semantic labels, and sufficient contrast in both themes.
- Canvas content needs an accessible text alternative or inspector path for keyboard and screen-reader users.

## 3. Engineering Rigor

### 3.1 Test discipline

- Every parser, Git miner, graph algorithm, scanner rule, and scoring function has deterministic unit tests.
- Tests run with the built-in runner: `node --test` (exposed as `npm test`).
- Tests run against committed or deterministically generated fixture repositories before UI integration.
- Tests must not depend on the developer's real repositories, network access, current time, locale, timezone, or unseeded randomness.
- Git fixtures use fixed authors, fixed commit timestamps, and fixed messages.
- Every bug fix includes a regression test that fails before the fix.
- Add adversarial and boundary tests: empty input, single file, maximum size, malformed syntax, binary data, symlink escape, and permission failure.
- Add determinism tests: run the same input twice and compare output byte-for-byte; where order is an input, shuffle it and assert the canonical result is unchanged.
- Snapshot tests are allowed only when the snapshot is reviewed and deterministic.

### 3.2 Dependency policy

- Runtime dependencies: none by default. Adding one requires a written justification, license review, and a replacement analysis.
- Development dependencies are allowed only when they materially improve reliability and cannot be replaced by `node:test`.
- Keep `package.json` honest: correct `engines`, `bin`, `files`, `license`, and scripts.
- Target supported Node.js LTS versions; the minimum is declared in `engines`.

### 3.3 Correctness and failure behavior

- Parse failures are data, not crashes: report file, line, language, and reason.
- Repository scans respect ignore rules and skip binary or oversized files with explicit counters.
- All file paths are normalized and compared with stable separators.
- CLI errors are actionable, concise, and exit non-zero.
- Server errors never leak absolute paths or repository contents beyond what the local user requested.

### 3.4 Performance budgets

- Initial CLI scan of a 10,000-file repository: target under 10 seconds on a modern laptop.
- Graph interaction: sustained 60 fps for visible nodes in the default viewport.
- Search: fuzzy file/symbol results in under 100 ms for 10,000 files after index build.
- Memory: avoid loading full file contents when metadata and imports suffice.
- Benchmarks are reproducible and committed with the release that claims them.
- A benchmark is not evidence unless the command, commit, Node.js version, operating system, CPU model, run count, and aggregation method are recorded. Report median and, where relevant, p95.
- Never compare timings across different machines or Node.js versions without saying so. Prefer relative budgets and committed fixtures over absolute stopwatch anecdotes.

### 3.5 Privacy and local-first guarantees

- No telemetry, analytics, crash reporting, or remote calls.
- No repository contents leave the machine except through an explicit user-initiated export.
- Static export must be self-contained and safe to share.
- Secrets and `.env` files are never parsed for content or embedded in reports.

### 3.6 Git and release hygiene

- One logical milestone per commit. Commit messages use Conventional Commits: `feat:`, `fix:`, `test:`, `docs:`, `refactor:`, `perf:`, `chore:`.
- Do not commit generated reports, caches, node_modules, or local configuration.
- Do not commit secrets, tokens, or machine-specific paths.
- Keep the working tree clean at each milestone boundary.
- Update `ROADMAP.md` checkboxes only when the phase acceptance criteria are demonstrably met.
- Update `docs/ARCHITECTURE.md` and `docs/DECISIONS.md` in the same commit as the behavior change.
- Use `docs:` for documentation-only commits, `test:` for test-only commits, and `feat:` / `fix:` / `perf:` / `refactor:` for product changes.

### 3.7 Solo flagship review discipline

Before marking any module or extension done, perform a self-review as if defending it in an interview:

1. Read the module end-to-end, including its tests and call sites.
2. Write down the failure-mode table: condition, detection, behavior, user-visible result.
3. Add or update adversarial tests for the failure modes that are not covered.
4. If the change affects performance, run the committed benchmark before and after and record the result.
5. Update `docs/ARCHITECTURE.md` and add or update an ADR in `docs/DECISIONS.md`.
6. Explain the data structure, algorithm, complexity, and rejected alternatives out loud. If any part requires hand-waving, stop and fix the design or the documentation.

Stop rule: do not start the next milestone while the current one has unexplained numbers, untested failure modes, or undocumented trade-offs.

## 4. Definition of Done

A change is done only when:

1. It matches the architecture and visual rules in this document.
2. It has deterministic tests, and `npm test` passes.
3. It does not add runtime dependencies without justification.
4. It does not degrade the performance budgets.
5. It is documented where behavior is non-obvious.
6. It is committed as a clean, reviewable milestone.
7. Its data model, algorithm, complexity, edge cases, failure modes, and trade-offs are recorded in `docs/ARCHITECTURE.md`.
8. Any non-obvious or hard-to-reverse decision has an ADR in `docs/DECISIONS.md`.
9. Any performance claim is backed by a reproducible benchmark with a recorded environment.
10. Any extension is modular, deterministic, tested, and zero-cost.