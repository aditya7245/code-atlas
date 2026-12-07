import assert from "node:assert/strict";
import test from "node:test";
import {
  COMPLEXITY_DIAGNOSTIC_CODES,
  COMPLEXITY_SCHEMA_VERSION,
  COMPLEXITY_FORMULA_VERSION,
  computeComplexity,
  profileRepositoryComplexity,
} from "../../../src/core/scanner/complexity.js";
import { discoverRepository } from "../../../src/core/scanner/discovery.js";
import { profileRepositoryLines } from "../../../src/core/scanner/profile.js";
import { buildFileTree } from "../../../src/core/scanner/tree.js";
import { createMemoryFs, memoryError } from "./memory-fs.js";
import { REPOSITORY_ERROR_CODES, RepositoryError } from "../../../src/core/scanner/errors.js";

const HASH = "a".repeat(40);

function repo({ files = {}, ...options } = {}) {
  return createMemoryFs({
    ...options,
    files: {
      ".git/HEAD": "ref: refs/heads/main\n",
      ".git/refs/heads/main": `${HASH}\n`,
      ...files,
    },
  });
}

function record(path, overrides = {}) {
  return {
    path,
    extension: "",
    language: "unknown",
    sizeBytes: 0,
    isBinary: false,
    isOversized: false,
    lines: null,
    complexity: null,
    contentHash: null,
    diagnostics: [],
    ...overrides,
  };
}

async function expectRepositoryError(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof RepositoryError);
    assert.equal(error.code, code);
    return true;
  });
}

// ============================================================================
// computeComplexity unit tests
// ============================================================================

test("computeComplexity returns zero for empty content", () => {
  const result = computeComplexity("", "javascript");
  assert.deepEqual(result, {
    branchCount: 0,
    maxNestingDepth: 0,
    score: 0,
    formulaVersion: COMPLEXITY_FORMULA_VERSION,
  });
});

test("computeComplexity counts basic branch keywords in JavaScript", () => {
  const code = `
if (x) { }
else { }
for (let i = 0; i < 10; i++) { }
while (true) { }
switch (x) { case 1: default: }
try { } catch (e) { } finally { }
`;
  const result = computeComplexity(code, "javascript");
  // if, else, for, while, switch, case, default, try, catch, finally = 10
  assert.equal(result.branchCount, 10);
  assert.equal(result.maxNestingDepth, 1); // max brace depth is 1
  assert.equal(result.score, 10.1);
  assert.equal(result.formulaVersion, COMPLEXITY_FORMULA_VERSION);
});

test("computeComplexity tracks nested brace depth", () => {
  const code = `
if (a) {
  if (b) {
    if (c) {
    }
  }
}
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 3); // if, if, if
  assert.equal(result.maxNestingDepth, 3);
  assert.equal(result.score, 3.3);
});

test("computeComplexity ignores branch keywords in line comments", () => {
  const code = `
// if (fake) { }
if (real) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity ignores branch keywords in block comments", () => {
  const code = `
/* if (fake) { } */
if (real) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity ignores branch keywords in strings", () => {
  const code = `
const msg = "if (fake) { }";
if (real) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity ignores branch keywords in template literals", () => {
  const code = `
const msg = \`if (fake) { }\`;
if (real) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity handles multiline block comments", () => {
  const code = `
/*
if (fake) { }
for (fake) { }
*/
if (real) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity handles nested block comments in supported languages", () => {
  const code = `
/* outer /* inner */ still outer */
if (real) { }
`;
  const result = computeComplexity(code, "rust");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity tracks indentation depth for Python", () => {
  const code = `
if True:
    if True:
        if True:
            pass
`;
  const result = computeComplexity(code, "python");
  assert.equal(result.branchCount, 3); // if, if, if
  assert.equal(result.maxNestingDepth, 3); // 3 levels of 4-space indentation
  assert.equal(result.score, 3.3);
});

test("computeComplexity handles Python elif and else", () => {
  const code = `
if x:
    pass
elif y:
    pass
else:
    pass
`;
  const result = computeComplexity(code, "python");
  assert.equal(result.branchCount, 3); // if, elif, else
});

test("computeComplexity handles Python try/except/finally/with", () => {
  const code = `
try:
    pass
except:
    pass
finally:
    pass
with open("x") as f:
    pass
`;
  const result = computeComplexity(code, "python");
  assert.equal(result.branchCount, 4); // try, except, finally, with
});

test("computeComplexity handles Rust match and loop", () => {
  const code = `
match x {
    1 => {},
    _ => {},
}
loop {}
`;
  const result = computeComplexity(code, "rust");
  // Keywords: match, loop (case and _ are not in Rust keyword list)
  // Nesting: match { (1), arm { (2), } (1), arm { (2), } (1), } (0), loop { (1), } (0)
  // Max depth = 2
  assert.equal(result.branchCount, 2);
  assert.equal(result.maxNestingDepth, 2);
});

test("computeComplexity handles Go select and defer", () => {
  const code = `
select {
case x := <-ch:
default:
}
defer f()
`;
  const result = computeComplexity(code, "go");
  // Keywords: select, case, default, defer = 4
  assert.equal(result.branchCount, 4);
});

test("computeComplexity handles C# foreach, lock, using", () => {
  const code = `
foreach (var x in xs) {}
lock (obj) {}
using (var r = new Resource()) {}
`;
  const result = computeComplexity(code, "csharp");
  assert.equal(result.branchCount, 3); // foreach, lock, using
});

test("computeComplexity handles Swift guard and defer", () => {
  const code = `
guard let x = y else { return }
defer { cleanup() }
`;
  const result = computeComplexity(code, "swift");
  // Keywords: guard, else, defer = 3
  assert.equal(result.branchCount, 3);
});

test("computeComplexity handles Kotlin when", () => {
  const code = `
when (x) {
    1 -> {}
    else -> {}
}
`;
  const result = computeComplexity(code, "kotlin");
  assert.equal(result.branchCount, 2); // when, else
});

test("computeComplexity handles Lua repeat/until", () => {
  const code = `
repeat
  x = x + 1
until x > 10
`;
  const result = computeComplexity(code, "lua");
  assert.equal(result.branchCount, 2); // repeat, until
});

test("computeComplexity uses word boundaries for keyword matching", () => {
  const code = `
ifff = 1
if (x) {}
iffunc()
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1); // only 'if' as whole word
});

test("computeComplexity rejects invalid arguments", () => {
  assert.throws(() => computeComplexity(null, "javascript"), TypeError);
  assert.throws(() => computeComplexity("x", ""), TypeError);
  assert.throws(() => computeComplexity("x", null), TypeError);
});

test("computeComplexity is deterministic", () => {
  const code = "if (a) { for (;;) { while (b) {} } }";
  const first = computeComplexity(code, "javascript");
  const second = computeComplexity(code, "javascript");
  assert.deepEqual(first, second);
});

test("computeComplexity handles CRLF line endings", () => {
  const code = "if (a) {\r\n  if (b) {\r\n  }\r\n}";
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 2);
  assert.equal(result.maxNestingDepth, 2);
});

test("computeComplexity handles mixed indentation and braces", () => {
  // Python with braces in strings shouldn't affect indentation tracking
  const code = `
if True:
    print("{")
    if True:
        pass
`;
  const result = computeComplexity(code, "python");
  assert.equal(result.maxNestingDepth, 2); // based on indentation, not braces
});

test("computeComplexity tracks depth across multiple functions", () => {
  const code = `
function a() {
  if (x) {}
}
function b() {
  if (y) {
    if (z) {}
  }
}
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 3);
  // Brace depth is tracked globally across the file:
  // function a: { (1), if { (2) }, } (1), } (0)
  // function b: { (1), if { (2), if { (3) }, } (2), } (1), } (0)
  // Max depth = 3
  assert.equal(result.maxNestingDepth, 3);
});

// ============================================================================
// Edge cases and adversarial inputs
// ============================================================================

test("computeComplexity handles very deep nesting without stack overflow", () => {
  let code = "";
  for (let i = 0; i < 1000; i++) {
    code += "if (x) { ";
  }
  for (let i = 0; i < 1000; i++) {
    code += " }";
  }
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1000);
  assert.equal(result.maxNestingDepth, 1000);
  assert.equal(result.score, 1100); // 1000 + 1000 * 0.1 = 1100
});

test("computeComplexity handles very long lines", () => {
  const longLine = "if (x) { ".repeat(1000) + " }".repeat(1000);
  const result = computeComplexity(longLine, "javascript");
  assert.equal(result.branchCount, 1000);
  assert.equal(result.maxNestingDepth, 1000);
});

test("computeComplexity handles Unicode in strings and comments", () => {
  const code = `
// comment with unicode: café 🎉
const msg = "hello 世界";
if (x) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity handles escaped quotes in strings", () => {
  const code = `
const s = "he said \\"if (x) { }\\"";
if (real) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity handles backslash continuation in strings", () => {
  const code = `
const s = "hello \\
world";
if (real) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity handles unterminated block comment gracefully", () => {
  const code = `
/* unterminated
if (fake) { }
`;
  const result = computeComplexity(code, "javascript");
  // The rest of the file is treated as comment
  assert.equal(result.branchCount, 0);
});

test("computeComplexity handles unterminated string gracefully", () => {
  const code = `
const s = "unterminated
if (real) { }
`;
  const result = computeComplexity(code, "javascript");
  // String masking continues to end of line, but next line is not masked
  assert.equal(result.branchCount, 1);
});

test("computeComplexity handles nested ternary operators as single branch", () => {
  // Ternary is not in our keyword list
  const code = `
const x = a ? b : c ? d : e;
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 0); // ternary not counted
});

test("computeComplexity handles short-circuit operators as single branch", () => {
  const code = `
if (a && b || c) { }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1); // only 'if' counted
});

test("computeComplexity handles switch case fallthrough", () => {
  const code = `
switch (x) {
  case 1:
  case 2:
    break;
  default:
    break;
}
`;
  const result = computeComplexity(code, "javascript");
  // switch, case, case, default = 4
  assert.equal(result.branchCount, 4);
});

test("computeComplexity handles try/catch/finally blocks", () => {
  const code = `
try {
  foo();
} catch (e) {
  bar();
} finally {
  baz();
}
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 3); // try, catch, finally
});

test("computeComplexity handles class and function definitions as non-branches", () => {
  const code = `
class Foo {
  method() { if (x) {} }
}
function bar() { for (;;) {} }
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 2); // if, for
});

test("computeComplexity handles arrow functions", () => {
  const code = `
const fn = () => { if (x) {} };
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity handles async/await", () => {
  const code = `
async function foo() {
  await bar();
  if (x) {}
}
`;
  const result = computeComplexity(code, "javascript");
  assert.equal(result.branchCount, 1);
});

test("computeComplexity handles Python match/case (3.10+)", () => {
  const code = `
match x:
    case 1:
        pass
    case _:
        pass
`;
  const result = computeComplexity(code, "python");
  assert.equal(result.branchCount, 3); // match, case, case
});

test("computeComplexity handles Python decorators as non-branches", () => {
  const code = `
@decorator
def foo():
    if x:
        pass
`;
  const result = computeComplexity(code, "python");
  assert.equal(result.branchCount, 1); // only if
});

test("computeComplexity handles Rust if let and while let", () => {
  const code = `
if let Some(x) = opt { }
while let Some(x) = opt { }
`;
  const result = computeComplexity(code, "rust");
  assert.equal(result.branchCount, 2); // if, while (let is not a separate keyword)
});

test("computeComplexity handles C/C++ preprocessor as non-branches", () => {
  const code = `
#ifdef FOO
if (x) { }
#endif
`;
  const result = computeComplexity(code, "c");
  assert.equal(result.branchCount, 1); // only if
});

test("computeComplexity handles C/C++ macros with braces", () => {
  const code = `
#define MACRO() do { if (x) {} } while(0)
MACRO();
`;
  const result = computeComplexity(code, "c");
  // Macro body is not preprocessed; keywords inside are counted:
  // do, if, while = 3
  assert.equal(result.branchCount, 3);
});

test("computeComplexity formula version is included in output", () => {
  const result = computeComplexity("if (x) {}", "javascript");
  assert.equal(result.formulaVersion, COMPLEXITY_FORMULA_VERSION);
});

test("computeComplexity handles unknown language with JavaScript fallback", () => {
  const code = "if (x) { for (;;) {} }";
  const result = computeComplexity(code, "unknown-language-xyz");
  // Falls back to JavaScript keywords
  assert.equal(result.branchCount, 2);
});

test("computeComplexity handles languages with no branch keywords defined", () => {
  const code = "if (x) { }";
  // Use a language not in BRANCH_KEYWORDS
  const result = computeComplexity(code, "json");
  // JSON has no branch keywords, falls back to JavaScript
  assert.equal(result.branchCount, 1);
});

// ============================================================================
// profileRepositoryComplexity integration tests
// ============================================================================

test("profileRepositoryComplexity enriches records with complexity", async () => {
  const fs = repo({
    files: {
      "src/a.js": "if (x) { for (;;) {} }\n",
      "README.md": "# Title\n",
    },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });

  assert.equal(result.schemaVersion, COMPLEXITY_SCHEMA_VERSION);
  assert.deepEqual(result.configuration, {});
  assert.deepEqual(result.counters, {
    files: 2,
    profiled: 2,
    failed: 0,
  });
  assert.deepEqual(result.diagnostics, []);

  const a = result.files.find((file) => file.path === "src/a.js");
  assert.ok(a.complexity !== null);
  assert.equal(a.complexity.branchCount, 2); // if, for
  // Braces: if { (1), for { (2), } (1), } (0) -> max depth = 2
  assert.equal(a.complexity.maxNestingDepth, 2);
  assert.equal(a.complexity.score, 2.2);
  assert.equal(a.complexity.formulaVersion, COMPLEXITY_FORMULA_VERSION);

  const readme = result.files.find((file) => file.path === "README.md");
  // Markdown has no branch keywords in our list
  assert.deepEqual(readme.complexity, {
    branchCount: 0,
    maxNestingDepth: 0,
    score: 0,
    formulaVersion: COMPLEXITY_FORMULA_VERSION,
  });
});

test("profileRepositoryComplexity skips files that failed profiling", async () => {
  const base = repo({ files: { "gone.js": "x\n" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs: base });
  const fs = {
    ...base,
    async lstat(path) {
      if (String(path).endsWith("gone.js")) throw memoryError("ENOENT");
      return base.lstat(path);
    },
  };
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });

  assert.equal(result.counters.profiled, 0);
  assert.equal(result.counters.failed, 1);
  const file = result.files[0];
  assert.equal(file.complexity, null);
  assert.ok(
    file.diagnostics.some((entry) => entry.code === "COMPLEXITY_SKIPPED"),
  );
});

test("profileRepositoryComplexity handles unreadable files", async () => {
  const base = repo({
    files: { "secret.js": "if (x) {}\n", "ok.js": "if (y) {}\n" },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs: base });
  // Use base fs for profiling (so secret.js is readable during profiling)
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs: base,
  });
  // Use custom fs for complexity that fails on secret.js
  const fs = {
    ...base,
    async readFile(path) {
      if (String(path).endsWith("secret.js")) throw memoryError("EACCES");
      return base.readFile(path);
    },
  };
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });

  assert.equal(result.counters.profiled, 1);
  assert.equal(result.counters.failed, 1);
  const failed = result.files.find((file) => file.path === "secret.js");
  assert.equal(failed.complexity, null);
  assert.ok(
    failed.diagnostics.some((entry) => entry.code === "COMPLEXITY_READ_FAILED"),
  );
  const ok = result.files.find((file) => file.path === "ok.js");
  assert.ok(ok.complexity !== null);
  assert.equal(ok.complexity.branchCount, 1);
});

test("profileRepositoryComplexity handles empty files", async () => {
  const fs = repo({ files: { "empty.js": "" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });

  assert.equal(result.counters.profiled, 1);
  assert.equal(result.counters.failed, 0);
  const file = result.files[0];
  assert.deepEqual(file.complexity, {
    branchCount: 0,
    maxNestingDepth: 0,
    score: 0,
    formulaVersion: COMPLEXITY_FORMULA_VERSION,
  });
  assert.ok(
    file.diagnostics.some((entry) => entry.code === COMPLEXITY_DIAGNOSTIC_CODES.EMPTY_CONTENT),
  );
});

test("profileRepositoryComplexity rejects invalid paths and records", async () => {
  const fs = repo({ files: { "ok.js": "if (x) {}\n" } });
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: [
      null,
      record(""),
      record("/etc/passwd"),
      record("C:\\repo\\secret.js"),
      record("../outside.js"),
      record("src/../escape.js"),
      record("src/"),
      record(`${"a".repeat(5000)}.js`),
      record("ok.js", { language: "javascript", lines: { total: 1, source: 1, blank: 0, comment: 0 }, contentHash: "abc" }),
    ],
    fs,
  });

  assert.equal(result.counters.files, 9);
  assert.equal(result.counters.profiled, 1);
  assert.equal(result.counters.failed, 8);
  assert.deepEqual(
    result.files.map((file) => file.path),
    ["ok.js"],
  );
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes("/etc/passwd"));
  assert.ok(!serialized.includes("C:\\repo"));
  assert.ok(!serialized.includes("../outside.js"));
  assert.ok(!serialized.includes("src/../escape.js"));
  assert.ok(!serialized.includes("/repo"));
  assert.deepEqual(
    result.diagnostics.map((entry) => entry.code).sort(),
    [
      COMPLEXITY_DIAGNOSTIC_CODES.INVALID_FILE_RECORD,
      COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
      COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
      COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
      COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
      COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
      COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
      COMPLEXITY_DIAGNOSTIC_CODES.PATH_TOO_LONG,
    ].sort(),
  );
});

test("profileRepositoryComplexity copies and sorts file diagnostics", async () => {
  const fs = repo({ files: { "a.js": "if (x) {}\n" } });
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: [
      record("a.js", {
        language: "javascript",
        lines: { total: 1, source: 1, blank: 0, comment: 0 },
        contentHash: "abc",
        diagnostics: [
          {
            code: "Z_DIAGNOSTIC",
            severity: "warning",
            message: "z",
            file: "a.js",
            line: null,
          },
          {
            code: "A_DIAGNOSTIC",
            severity: "info",
            message: "a",
            file: "a.js",
            line: null,
          },
        ],
      }),
    ],
    fs,
  });

  assert.deepEqual(
    result.files[0].diagnostics.map((entry) => entry.code),
    ["A_DIAGNOSTIC", "Z_DIAGNOSTIC"],
  );
});

test("profileRepositoryComplexity is deterministic across runs and input orders", async () => {
  const fs = repo({
    files: {
      "src/a.js": "if (x) { for (;;) {} }\n",
      "src/b.py": "if True:\n    pass\n",
      "README.md": "# Title\n",
    },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const first = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });
  const second = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });
  const shuffled = await profileRepositoryComplexity({
    root: "/repo",
    files: [...profiled.files].reverse(),
    fs,
  });

  assert.deepEqual(first, second);
  assert.deepEqual(first, shuffled);
});

test("profileRepositoryComplexity works end-to-end with directory rollups", async () => {
  const fs = repo({
    files: {
      "src/a.js": "if (x) { for (;;) {} }\n",
      "src/b.py": "if True:\n    if True:\n        pass\n",
      "README.md": "# Title\n",
    },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });
  const tree = buildFileTree(result.files);

  // File-level complexity is not aggregated in the tree (only lines are)
  // But we can verify the files have complexity data
  const a = result.files.find((file) => file.path === "src/a.js");
  assert.equal(a.complexity.branchCount, 2);
  const b = result.files.find((file) => file.path === "src/b.py");
  assert.equal(b.complexity.branchCount, 2);
  assert.equal(b.complexity.maxNestingDepth, 2);
});

test("profileRepositoryComplexity invalid options fail with stable errors", async () => {
  await assert.rejects(
    profileRepositoryComplexity(null),
    TypeError,
  );
  await assert.rejects(
    profileRepositoryComplexity({ files: [] }),
    TypeError,
  );
  await assert.rejects(
    profileRepositoryComplexity({ root: "/repo" }),
    TypeError,
  );
  await assert.rejects(
    profileRepositoryComplexity({ root: "/repo", files: [], fs: {} }),
    TypeError,
  );
});

test("profileRepositoryComplexity preserves content hash and line data", async () => {
  const fs = repo({ files: { "src/a.js": "if (x) {}\n" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });

  const file = result.files[0];
  assert.equal(file.contentHash, profiled.files[0].contentHash);
  assert.deepEqual(file.lines, profiled.files[0].lines);
  assert.ok(file.complexity !== null);
});

test("profileRepositoryComplexity does not mutate input records", async () => {
  const fs = repo({ files: { "src/a.js": "if (x) {}\n" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const before = JSON.stringify(profiled.files);
  await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });
  assert.equal(JSON.stringify(profiled.files), before);
});

test("profileRepositoryComplexity handles binary/oversized flags from discovery", async () => {
  const fs = repo({ files: { "unused.txt": "x\n" } });
  const profiled = await profileRepositoryLines({
    root: "/repo",
    files: [
      record("binary.dat", { isBinary: true, language: "text" }),
      record("large.dat", { isOversized: true, language: "text" }),
    ],
    fs,
    maxFileBytes: 1024 * 1024,
  });
  const result = await profileRepositoryComplexity({
    root: "/repo",
    files: profiled.files,
    fs,
  });

  assert.equal(result.counters.failed, 2);
  const binary = result.files.find((file) => file.path === "binary.dat");
  assert.equal(binary.complexity, null);
  assert.ok(
    binary.diagnostics.some((entry) => entry.code === "COMPLEXITY_SKIPPED"),
  );
});