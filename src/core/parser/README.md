# Parser

Multi-language import and symbol extraction.

Planned adapters:

- JavaScript / TypeScript: ESM, CommonJS, re-exports, deterministic dynamic imports.
- Python: absolute and relative imports, package resolution.
- C / C++: includes, local/system separation, basic macro guards.
- Java: package declarations and import resolution.
- Go: package clauses, import blocks, aliases, internal package rules.

Adapters return plain data plus per-file diagnostics. Parse failures never abort the full analysis.