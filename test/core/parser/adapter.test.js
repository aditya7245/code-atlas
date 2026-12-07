/**
 * Tests for the parser adapter interface and registry.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  adapterRegistry,
  BaseAdapter,
  DIAGNOSTIC_SEVERITY,
  SYMBOL_KINDS,
  IMPORT_KINDS,
  createDiagnostic,
} from "../../../src/core/parser/adapter.js";

describe("adapter interface", () => {
  describe("createDiagnostic", () => {
    it("creates a diagnostic with all fields", () => {
      const d = createDiagnostic({
        code: "TEST_CODE",
        severity: DIAGNOSTIC_SEVERITY.ERROR,
        message: "Test message",
        file: "src/test.js",
        line: 42,
      });

      assert.deepEqual(d, {
        code: "TEST_CODE",
        severity: "error",
        message: "Test message",
        file: "src/test.js",
        line: 42,
      });
    });

    it("accepts null line", () => {
      const d = createDiagnostic({
        code: "TEST_CODE",
        severity: DIAGNOSTIC_SEVERITY.WARNING,
        message: "Test message",
        file: "src/test.js",
        line: null,
      });

      assert.equal(d.line, null);
    });

    it("accepts all severity levels", () => {
      for (const severity of Object.values(DIAGNOSTIC_SEVERITY)) {
        const d = createDiagnostic({
          code: "TEST",
          severity,
          message: "msg",
          file: "f.js",
          line: 1,
        });
        assert.equal(d.severity, severity);
      }
    });
  });

  describe("BaseAdapter", () => {
    class TestAdapter extends BaseAdapter {
      constructor() {
        super("testlang", ["test"]);
      }

      extract(text, filePath) {
        return { symbols: [], imports: [], diagnostics: [] };
      }
    }

    it("generates stable symbol IDs", () => {
      const adapter = new TestAdapter();
      const id1 = adapter.makeSymbolId("src/a.js", "function", "foo", 10);
      const id2 = adapter.makeSymbolId("src/a.js", "function", "foo", 10);
      const id3 = adapter.makeSymbolId("src/a.js", "function", "bar", 10);

      assert.equal(id1, id2);
      assert.notEqual(id1, id3);
      assert.match(id1, /^src\/a\.js:function:foo:10$/);
    });

    it("generates stable import IDs", () => {
      const adapter = new TestAdapter();
      const id1 = adapter.makeImportId("src/a.js", "./b", 5);
      const id2 = adapter.makeImportId("src/a.js", "./b", 5);
      const id3 = adapter.makeImportId("src/a.js", "./c", 5);

      assert.equal(id1, id2);
      assert.notEqual(id1, id3);
      assert.match(id1, /^src\/a\.js:import:\.\/b:5$/);
    });

    it("creates error diagnostics with language prefix", () => {
      const adapter = new TestAdapter();
      const d = adapter.makeError("PARSE_FAILED", "Failed to parse", "src/a.js", 1);

      assert.equal(d.code, "PARSE_TESTLANG_PARSE_FAILED");
      assert.equal(d.severity, "error");
      assert.equal(d.file, "src/a.js");
      assert.equal(d.line, 1);
    });

    it("creates warning diagnostics", () => {
      const adapter = new TestAdapter();
      const d = adapter.makeWarning("UNUSED_IMPORT", "Unused import", "src/a.js", 2);

      assert.equal(d.severity, "warning");
    });

    it("creates info diagnostics", () => {
      const adapter = new TestAdapter();
      const d = adapter.makeInfo("SKIPPED", "Skipped dynamic import", "src/a.js", 3);

      assert.equal(d.severity, "info");
    });

    it("throws if extract not implemented", () => {
      const adapter = new TestAdapter();
      // We override extract to not call super
      class IncompleteAdapter extends BaseAdapter {
        constructor() {
          super("incomplete", ["inc"]);
        }
      }
      const incomplete = new IncompleteAdapter();
      assert.throws(() => incomplete.extract("", "x.inc"), /extract\(\) must be implemented/);
    });
  });

  describe("AdapterRegistry", () => {
    let registry;
    let AdapterRegistry;

    beforeEach(async () => {
      const mod = await import("../../../src/core/parser/adapter.js");
      AdapterRegistry = mod.AdapterRegistry;
      registry = new AdapterRegistry();
    });

    it("registers and retrieves adapter by language", () => {
      class TestAdapter extends BaseAdapter {
        constructor() {
          super("mylang", ["ml"]);
        }
        extract() { return { symbols: [], imports: [], diagnostics: [] }; }
      }

      registry.register(new TestAdapter());
      const adapter = registry.getByLanguage("mylang");
      assert.ok(adapter);
      assert.equal(adapter.language, "mylang");
    });

    it("registers and retrieves adapter by extension", () => {
      class TestAdapter extends BaseAdapter {
        constructor() {
          super("mylang", ["ml", "ml2"]);
        }
        extract() { return { symbols: [], imports: [], diagnostics: [] }; }
      }

      registry.register(new TestAdapter());
      const adapter = registry.getByExtension("ml");
      assert.ok(adapter);
      assert.equal(adapter.language, "mylang");

      const adapter2 = registry.getByExtension("ml2");
      assert.ok(adapter2);
      assert.equal(adapter2.language, "mylang");
    });

    it("returns undefined for unknown language", () => {
      const adapter = registry.getByLanguage("nonexistent");
      assert.equal(adapter, undefined);
    });

    it("returns undefined for unknown extension", () => {
      const adapter = registry.getByExtension("xyz");
      assert.equal(adapter, undefined);
    });

    it("gets adapter for file path", () => {
      class TestAdapter extends BaseAdapter {
        constructor() {
          super("mylang", ["ml"]);
        }
        extract() { return { symbols: [], imports: [], diagnostics: [] }; }
      }

      registry.register(new TestAdapter());
      const adapter = registry.getForFile("src/file.ml");
      assert.ok(adapter);
      assert.equal(adapter.language, "mylang");
    });

    it("returns undefined for file with unknown extension", () => {
      const adapter = registry.getForFile("src/file.unknown");
      assert.equal(adapter, undefined);
    });

    it("returns sorted languages", () => {
      class A extends BaseAdapter { constructor() { super("zlang", ["z"]); } extract() { return { symbols: [], imports: [], diagnostics: [] }; } }
      class B extends BaseAdapter { constructor() { super("alang", ["a"]); } extract() { return { symbols: [], imports: [], diagnostics: [] }; } }

      registry.register(new A());
      registry.register(new B());

      const langs = registry.getLanguages();
      assert.deepEqual(langs, ["alang", "zlang"]);
    });
  });
});