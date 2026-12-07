# Parser

Multi-language import and symbol extraction.

## Implemented Adapters

- JavaScript / TypeScript: ESM, CommonJS, dynamic imports (literal specifiers), re-exports, export declarations. Symbol extraction for functions, classes, variables, methods, interfaces, types, enums.

## Planned Adapters

- Python: absolute and relative imports, package resolution.
- C / C++: includes, local/system separation, basic macro guards.
- Java: package declarations and import resolution.
- Go: package clauses, import blocks, aliases, internal package rules.

## Interface

Adapters return plain data plus per-file diagnostics. Parse failures never abort the full analysis.

```javascript
import { parseRepository } from "./parser/index.js";

const { symbols, imports, diagnostics } = await parseRepository({
  files: discovery.files,
  fs: createNodeFs(),
});
```

## Data Models

### SymbolRecord
```json
{
  "id": "src/index.js:function:greet:1",
  "file": "src/index.js",
  "name": "greet",
  "kind": "function",
  "startLine": 1,
  "endLine": 3,
  "exported": true,
  "language": "javascript"
}
```

### ImportEdge
```json
{
  "id": "src/index.js:import:./utils:1",
  "from": "src/index.js",
  "to": null,
  "specifier": "./utils",
  "kind": "static",
  "line": 1,
  "resolved": false,
  "external": false,
  "resolution": { "strategy": "esm", "candidates": ["./utils"] }
}
```

## Diagnostics

Parse problems are reported as diagnostics with stable codes:
- `PARSE_JAVASCRIPT_READ_FAILED` - file read error
- `PARSE_TYPESCRIPT_READ_FAILED` - file read error
- Adapter-specific codes for malformed syntax, unsupported constructs, etc.

Severity levels: `error`, `warning`, `info`.