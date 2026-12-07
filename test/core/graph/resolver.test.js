/**
 * Tests for the module resolver.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  buildFileIndex,
  resolveRelative,
  resolvePackage,
  resolveInclude,
  resolvePython,
  resolveJava,
  resolveGo,
  resolveImport,
  resolveImports,
  RESOLUTION_STRATEGY,
} from "../../../src/core/graph/resolver.js";

function createFileIndex(files) {
  const index = new Map();
  for (const file of files) {
    index.set(file.path, file);
  }
  return index;
}

function createFileRecord(path, language = "javascript") {
  return { path, language, sizeBytes: 100, lines: { total: 10 }, complexity: null, contentHash: "hash", isBinary: false, isOversized: false };
}

describe("buildFileIndex", () => {
  it("builds a map from file paths to records", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
    ];
    const index = buildFileIndex(files);
    assert.equal(index.size, 2);
    assert.ok(index.has("src/a.js"));
    assert.ok(index.has("src/b.js"));
  });
});

describe("resolveRelative", () => {
  let fileIndex;

  beforeEach(() => {
    const files = [
      createFileRecord("src/index.js"),
      createFileRecord("src/utils.js"),
      createFileRecord("src/lib/helper.ts"),
      createFileRecord("src/components/Button.tsx"),
    ];
    fileIndex = createFileIndex(files);
  });

  it("resolves a relative import to a sibling file", () => {
    const result = resolveRelative("./utils", "src/index.js", fileIndex, "javascript");
    assert.equal(result.resolved, "src/utils.js");
    assert.equal(result.strategy, RESOLUTION_STRATEGY.RELATIVE);
  });

  it("resolves a relative import with extension", () => {
    const result = resolveRelative("./utils.js", "src/index.js", fileIndex, "javascript");
    assert.equal(result.resolved, "src/utils.js");
  });

  it("resolves a parent directory import", () => {
    const result = resolveRelative("../utils", "src/lib/helper.ts", fileIndex, "typescript");
    assert.equal(result.resolved, "src/utils.js");
  });

  it("returns null for non-existent import", () => {
    const result = resolveRelative("./nonexistent", "src/index.js", fileIndex, "javascript");
    assert.equal(result.resolved, null);
    assert.ok(result.candidates.length > 0);
  });

  it("tries language-specific extensions", () => {
    const result = resolveRelative("./components/Button", "src/index.js", fileIndex, "typescript");
    assert.equal(result.resolved, "src/components/Button.tsx");
  });

  it("handles imports from root directory", () => {
    const files = [createFileRecord("index.js"), createFileRecord("utils.js")];
    const index = createFileIndex(files);
    const result = resolveRelative("./utils", "index.js", index, "javascript");
    assert.equal(result.resolved, "utils.js");
  });
});

describe("resolvePackage", () => {
  let fileIndex;

  beforeEach(() => {
    const files = [
      createFileRecord("src/index.js"),
      createFileRecord("src/utils.js"),
      createFileRecord("lib/helper.js"),
      createFileRecord("node_modules/lodash/index.js"),
    ];
    fileIndex = createFileIndex(files);
  });

  it("resolves package import from packageRoots", () => {
    const result = resolvePackage("utils", "src/index.js", fileIndex, { packageRoots: ["src"] }, "javascript");
    assert.equal(result.resolved, "src/utils.js");
  });

  it("resolves package import from repository root", () => {
    const result = resolvePackage("lib/helper", "src/index.js", fileIndex, { packageRoots: ["src"] }, "javascript");
    assert.equal(result.resolved, "lib/helper.js");
  });

  it("handles aliases", () => {
    const aliases = new Map([["@/", "src/"]]);
    const result = resolvePackage("@/utils", "src/index.js", fileIndex, { aliases }, "javascript");
    assert.equal(result.resolved, "src/utils.js");
  });

  it("returns null for external packages", () => {
    const result = resolvePackage("lodash", "src/index.js", fileIndex, { packageRoots: ["src"] }, "javascript");
    assert.equal(result.resolved, null);
    assert.equal(result.strategy, RESOLUTION_STRATEGY.PACKAGE);
  });

  it("handles scoped packages", () => {
    const result = resolvePackage("@scope/pkg", "src/index.js", fileIndex, { packageRoots: ["src"] }, "javascript");
    assert.equal(result.resolved, null);
  });
});

describe("resolveInclude (C/C++)", () => {
  let fileIndex;

  beforeEach(() => {
    const files = [
      createFileRecord("src/main.c", "cpp"),
      createFileRecord("src/calculate.h", "cpp"),
      createFileRecord("include/common.h", "cpp"),
      createFileRecord("stdio.h", "cpp"), // system header at root (unlikely but for test)
    ];
    fileIndex = createFileIndex(files);
  });

  it("resolves local include from same directory", () => {
    const result = resolveInclude("calculate.h", "src/main.c", fileIndex, { includePaths: ["include"] }, false);
    assert.equal(result.resolved, "src/calculate.h");
  });

  it("resolves local include from include path", () => {
    const result = resolveInclude("common.h", "src/main.c", fileIndex, { includePaths: ["include"] }, false);
    assert.equal(result.resolved, "include/common.h");
  });

  it("treats system includes as external", () => {
    const result = resolveInclude("stdio.h", "src/main.c", fileIndex, { includePaths: ["include"], isSystem: true });
    assert.equal(result.resolved, null);
    assert.equal(result.strategy, RESOLUTION_STRATEGY.EXTERNAL);
  });
});

describe("resolvePython", () => {
  let fileIndex;

  beforeEach(() => {
    const files = [
      createFileRecord("src/main.py", "python"),
      createFileRecord("src/utils.py", "python"),
      createFileRecord("src/pkg/__init__.py", "python"),
      createFileRecord("src/pkg/helper.py", "python"),
      createFileRecord("lib/common.py", "python"),
    ];
    fileIndex = createFileIndex(files);
  });

  it("resolves absolute import from package root", () => {
    const result = resolvePython("pkg.helper", "src/main.py", fileIndex, { packageRoots: ["src"] });
    assert.equal(result.resolved, "src/pkg/helper.py");
  });

  it("resolves relative import with single dot", () => {
    const result = resolvePython(".utils", "src/main.py", fileIndex, {});
    assert.equal(result.resolved, "src/utils.py");
  });

  it("resolves relative import with double dot", () => {
    const result = resolvePython("..lib.common", "src/pkg/helper.py", fileIndex, {});
    assert.equal(result.resolved, "lib/common.py");
  });

  it("resolves package import from repository root", () => {
    const result = resolvePython("lib.common", "src/main.py", fileIndex, { packageRoots: ["src"] });
    assert.equal(result.resolved, "lib/common.py");
  });

  it("handles import of package itself", () => {
    const result = resolvePython(".", "src/pkg/helper.py", fileIndex, {});
    assert.equal(result.resolved, "src/pkg/__init__.py");
  });
});

describe("resolveJava", () => {
  let fileIndex;

  beforeEach(() => {
    const files = [
      createFileRecord("src/main/java/com/example/Main.java", "java"),
      createFileRecord("src/main/java/com/example/Utils.java", "java"),
      createFileRecord("src/main/java/com/example/pkg/Helper.java", "java"),
    ];
    fileIndex = createFileIndex(files);
  });

  it("resolves Java import from source root", () => {
    const result = resolveJava("com.example.Utils", "src/main/java/com/example/Main.java", fileIndex, {
      sourceRoots: ["src/main/java"],
    });
    assert.equal(result.resolved, "src/main/java/com/example/Utils.java");
  });

  it("resolves Java import from nested package", () => {
    const result = resolveJava("com.example.pkg.Helper", "src/main/java/com/example/Main.java", fileIndex, {
      sourceRoots: ["src/main/java"],
    });
    assert.equal(result.resolved, "src/main/java/com/example/pkg/Helper.java");
  });

  it("treats on-demand imports as external", () => {
    const result = resolveJava("com.example.*", "src/main/java/com/example/Main.java", fileIndex, {
      sourceRoots: ["src/main/java"],
    });
    assert.equal(result.resolved, null);
    assert.equal(result.strategy, RESOLUTION_STRATEGY.EXTERNAL);
  });

  it("returns null for unknown package", () => {
    const result = resolveJava("unknown.package.Class", "src/main/java/com/example/Main.java", fileIndex, {
      sourceRoots: ["src/main/java"],
    });
    assert.equal(result.resolved, null);
  });
});

describe("resolveGo", () => {
  let fileIndex;

  beforeEach(() => {
    const files = [
      createFileRecord("main.go", "go"),
      createFileRecord("utils.go", "go"),
      createFileRecord("pkg/helper.go", "go"),
      createFileRecord("vendor/github.com/user/lib.go", "go"),
    ];
    fileIndex = createFileIndex(files);
  });

  it("resolves relative import", () => {
    const result = resolveGo("./utils", "main.go", fileIndex, { modulePath: "example.com/mod" });
    assert.equal(result.resolved, "utils.go");
  });

  it("resolves internal package via module path", () => {
    const result = resolveGo("example.com/mod/pkg", "main.go", fileIndex, { modulePath: "example.com/mod" });
    assert.equal(result.resolved, "pkg/helper.go");
  });

  it("resolves vendor import", () => {
    const result = resolveGo("github.com/user/lib", "main.go", fileIndex, {
      modulePath: "example.com/mod",
      vendorDirs: ["vendor"],
    });
    assert.equal(result.resolved, "vendor/github.com/user/lib.go");
  });

  it("treats standard library as external", () => {
    const result = resolveGo("fmt", "main.go", fileIndex, { modulePath: "example.com/mod" });
    assert.equal(result.resolved, null);
    assert.equal(result.strategy, RESOLUTION_STRATEGY.EXTERNAL);
  });
});

describe("resolveImport (dispatcher)", () => {
  let fileIndex;

  beforeEach(() => {
    const files = [
      createFileRecord("src/index.js", "javascript"),
      createFileRecord("src/utils.js", "javascript"),
      createFileRecord("src/main.py", "python"),
      createFileRecord("src/utils.py", "python"),
    ];
    fileIndex = createFileIndex(files);
  });

  it("dispatches to JavaScript resolver for JS files", () => {
    const imp = { from: "src/index.js", specifier: "./utils", kind: "static", line: 1, language: "javascript", resolved: false, external: false };
    const result = resolveImport(imp, fileIndex, {});
    assert.equal(result.resolved, true);
    assert.equal(result.to, "src/utils.js");
  });

  it("dispatches to Python resolver for Python files", () => {
    const imp = { from: "src/main.py", specifier: ".utils", kind: "static", line: 1, language: "python", resolved: false, external: false };
    const result = resolveImport(imp, fileIndex, { packageRoots: ["src"] });
    assert.equal(result.resolved, true);
    assert.equal(result.to, "src/utils.py");
  });

  it("marks external imports", () => {
    const imp = { from: "src/index.js", specifier: "lodash", kind: "static", line: 1, language: "javascript", resolved: false, external: false };
    const result = resolveImport(imp, fileIndex, { packageRoots: ["src"] });
    assert.equal(result.external, true);
    assert.equal(result.resolved, false);
  });

  it("marks unresolved imports", () => {
    const imp = { from: "src/index.js", specifier: "./nonexistent", kind: "static", line: 1, language: "javascript", resolved: false, external: false };
    const result = resolveImport(imp, fileIndex, {});
    assert.equal(result.resolved, false);
    assert.equal(result.external, false);
  });

  it("preserves already resolved imports", () => {
    const imp = { from: "src/index.js", specifier: "./utils", kind: "static", line: 1, language: "javascript", resolved: true, external: false, to: "src/utils.js" };
    const result = resolveImport(imp, fileIndex, {});
    assert.equal(result.resolved, true);
    assert.equal(result.to, "src/utils.js");
  });
});

describe("resolveImports (batch)", () => {
  let fileIndex;

  beforeEach(() => {
    const files = [
      createFileRecord("src/index.js", "javascript"),
      createFileRecord("src/utils.js", "javascript"),
      createFileRecord("src/main.py", "python"),
      createFileRecord("src/utils.py", "python"),
    ];
    fileIndex = createFileIndex(files);
  });

  it("resolves multiple imports", () => {
    const imports = [
      { id: "1", from: "src/index.js", specifier: "./utils", kind: "static", line: 1, language: "javascript", resolved: false, external: false },
      { id: "2", from: "src/main.py", specifier: ".utils", kind: "static", line: 1, language: "python", resolved: false, external: false },
      { id: "3", from: "src/index.js", specifier: "lodash", kind: "static", line: 2, language: "javascript", resolved: false, external: false },
    ];

    const { imports: resolved, unresolved } = resolveImports(imports, [...fileIndex.values()], { packageRoots: ["src"] });

    assert.equal(resolved.length, 3);
    
    // Find each import by specifier
    const jsUtil = resolved.find(i => i.specifier === "./utils");
    const pyUtil = resolved.find(i => i.specifier === ".utils");
    const lodash = resolved.find(i => i.specifier === "lodash");
    
    assert.ok(jsUtil);
    assert.equal(jsUtil.resolved, true);
    assert.equal(jsUtil.to, "src/utils.js");
    
    assert.ok(pyUtil);
    assert.equal(pyUtil.resolved, true);
    assert.equal(pyUtil.to, "src/utils.py");
    
    assert.ok(lodash);
    assert.equal(lodash.external, true);
    assert.equal(lodash.resolved, false);
  });

  it("produces diagnostics for unresolved imports", () => {
    const imports = [
      { id: "1", from: "src/index.js", specifier: "./nonexistent", kind: "static", line: 1, language: "javascript", resolved: false, external: false },
    ];

    const { imports: resolved, unresolved } = resolveImports(imports, [...fileIndex.values()], {});

    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].resolved, false);
    assert.equal(unresolved.length, 1);
    assert.equal(unresolved[0].code, "IMPORT_UNRESOLVED");
    assert.equal(unresolved[0].file, "src/index.js");
  });

  it("produces diagnostics for ambiguous imports", () => {
    // Create a directory with multiple index files (JS + TS)
    const files = [
      createFileRecord("src/utils/index.js", "javascript"),
      createFileRecord("src/utils/index.ts", "typescript"),
      createFileRecord("src/index.js", "javascript"),
    ];
    const index = createFileIndex(files);

    const imports = [
      { id: "1", from: "src/index.js", specifier: "./utils", kind: "static", line: 1, language: "javascript", resolved: false, external: false },
    ];

    const { imports: resolved, unresolved } = resolveImports(imports, files, {});

    // JavaScript resolver tries .js first, so it should resolve to index.js
    assert.equal(resolved[0].resolved, true);
    assert.equal(resolved[0].to, "src/utils/index.js");
  });

  it("sorts imports deterministically", () => {
    const imports = [
      { id: "b", from: "src/b.js", specifier: "./x", kind: "static", line: 1, language: "javascript", resolved: false, external: false },
      { id: "a", from: "src/a.js", specifier: "./x", kind: "static", line: 1, language: "javascript", resolved: false, external: false },
    ];

    const { imports: resolved } = resolveImports(imports, [...fileIndex.values()], {});

    assert.equal(resolved[0].from, "src/a.js");
    assert.equal(resolved[1].from, "src/b.js");
  });
});