/**
 * Tests for the JavaScript/TypeScript parser adapter.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { JavaScriptAdapter, TypeScriptAdapter } from "../../../src/core/parser/javascript.js";
import { SYMBOL_KINDS, IMPORT_KINDS, DIAGNOSTIC_SEVERITY } from "../../../src/core/parser/adapter.js";

describe("JavaScriptAdapter", () => {
  let adapter;

  beforeEach(() => {
    adapter = new JavaScriptAdapter();
  });

  describe("basic extraction", () => {
    it("returns empty results for empty file", () => {
      const result = adapter.extract("", "test.js");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
      assert.deepEqual(result.diagnostics, []);
    });

    it("returns empty results for whitespace only", () => {
      const result = adapter.extract("   \n\t\n  ", "test.js");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });

    it("handles files with only comments", () => {
      const code = `// comment\n/* block */\n`;
      const result = adapter.extract(code, "test.js");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });
  });

  describe("ESM imports", () => {
    it("parses named imports", () => {
      const code = `import { foo, bar } from './utils';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 2);
      // Named imports are sorted alphabetically for determinism
      assert.equal(result.imports[0].specifier, "./utils:bar");
      assert.equal(result.imports[1].specifier, "./utils:foo");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.STATIC);
      assert.equal(result.imports[0].line, 1);
      assert.equal(result.imports[0].external, false);
      assert.equal(result.imports[0].resolved, false);
    });

    it("parses default import", () => {
      const code = `import MyDefault from './module';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "./module:default");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.STATIC);
    });

    it("parses default + named imports", () => {
      const code = `import React, { useState, useEffect } from 'react';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 3);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["react:default", "react:useEffect", "react:useState"]);
      // External package
      assert.equal(result.imports[0].external, true);
    });

    it("parses namespace import", () => {
      const code = `import * as Utils from './utils';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "./utils:*");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.STATIC);
    });

    it("parses side-effect import", () => {
      const code = `import './polyfill';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "./polyfill");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.STATIC);
    });

    it("handles single and double quotes", () => {
      const code1 = `import { a } from "./mod";`;
      const code2 = `import { a } from './mod';`;
      const r1 = adapter.extract(code1, "test.js");
      const r2 = adapter.extract(code2, "test.js");
      assert.equal(r1.imports[0].specifier, "./mod:a");
      assert.equal(r2.imports[0].specifier, "./mod:a");
    });

    it("handles backticks (template literals not in import)", () => {
      // Backticks are not valid in import specifiers but we handle them in masking
      const code = `import { a } from \`./mod\`;`; // Invalid but tests masking
      const result = adapter.extract(code, "test.js");
      // Template literal in import position - should not crash
      assert.ok(Array.isArray(result.imports));
    });
  });

  describe("CommonJS require", () => {
    it("parses const require", () => {
      const code = `const fs = require('fs');`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "fs");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.REQUIRE);
      assert.equal(result.imports[0].external, true);
    });

    it("parses let/var require", () => {
      const code1 = `let x = require('./local');`;
      const code2 = `var y = require('./local');`;
      const r1 = adapter.extract(code1, "test.js");
      const r2 = adapter.extract(code2, "test.js");
      assert.equal(r1.imports[0].specifier, "./local");
      assert.equal(r2.imports[0].specifier, "./local");
      assert.equal(r1.imports[0].external, false);
    });

    it("parses standalone require", () => {
      const code = `require('./side-effect');`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "./side-effect");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.REQUIRE);
    });

    it("handles single and double quotes in require", () => {
      const code1 = `const a = require("mod");`;
      const code2 = `const a = require('mod');`;
      const r1 = adapter.extract(code1, "test.js");
      const r2 = adapter.extract(code2, "test.js");
      assert.equal(r1.imports[0].specifier, "mod");
      assert.equal(r2.imports[0].specifier, "mod");
    });
  });

  describe("Dynamic imports", () => {
    it("parses dynamic import with literal string", () => {
      const code = `const mod = await import('./lazy');`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "./lazy");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.DYNAMIC);
      assert.equal(result.imports[0].external, false);
    });

    it("parses dynamic import with double quotes", () => {
      const code = `import("./lazy");`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports[0].specifier, "./lazy");
    });

    it("does not parse dynamic import with non-literal (variable)", () => {
      const code = `const path = './mod'; import(path);`;
      const result = adapter.extract(code, "test.js");
      // Variable specifier - not a literal string, should not match
      // Our pattern only matches literal strings
      assert.equal(result.imports.length, 0);
    });

    it("does not parse dynamic import with template literal", () => {
      const code = `import(\`./mod\${name}\`);`;
      const result = adapter.extract(code, "test.js");
      // Template literal - not a simple literal, should not match
      assert.equal(result.imports.length, 0);
    });
  });

  describe("Re-exports", () => {
    it("parses named re-export", () => {
      const code = `export { foo, bar } from './utils';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 2);
      assert.equal(result.imports[0].kind, IMPORT_KINDS.REEXPORT);
      // Named exports sorted alphabetically
      assert.equal(result.imports[0].specifier, "./utils:bar");
      assert.equal(result.imports[1].specifier, "./utils:foo");
    });

    it("parses namespace re-export", () => {
      const code = `export * from './utils';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].kind, IMPORT_KINDS.REEXPORT);
      // Namespace re-export uses the specifier directly
      assert.equal(result.imports[0].specifier, "./utils");
    });

    it("parses re-export with as clause", () => {
      const code = `export { foo as bar } from './utils';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 1);
      // Our pattern extracts the original name before 'as'
      assert.equal(result.imports[0].specifier, "./utils:foo");
    });
  });

  describe("Export declarations (symbols)", () => {
    it("marks exported function", () => {
      const code = `export function greet() {}`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "greet");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
      assert.equal(result.symbols[0].exported, true);
      assert.equal(result.symbols[0].startLine, 1);
    });

    it("marks exported class", () => {
      const code = `export class Person {}`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "Person");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
      assert.equal(result.symbols[0].exported, true);
    });

    it("marks exported const/let/var", () => {
      const code = `export const VERSION = '1.0.0';`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "VERSION");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.VARIABLE);
      assert.equal(result.symbols[0].exported, true);
    });

    it("marks non-exported symbols as not exported", () => {
      const code = `function internal() {}`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].exported, false);
    });

    it("handles export default function", () => {
      const code = `export default function() {}`;
      const result = adapter.extract(code, "test.js");
      // Anonymous default export - may not extract a named symbol
      // But should not crash
      assert.ok(Array.isArray(result.symbols));
    });

    it("handles export default class", () => {
      const code = `export default class {}`;
      const result = adapter.extract(code, "test.js");
      assert.ok(Array.isArray(result.symbols));
    });
  });

  describe("Symbol extraction", () => {
    it("extracts function declaration", () => {
      const code = `function add(a, b) { return a + b; }`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "add");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("extracts async function", () => {
      const code = `async function fetchData() {}`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "fetchData");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("extracts class declaration", () => {
      const code = `class User { constructor(name) { this.name = name; } }`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "User");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
    });

    it("extracts const variable", () => {
      const code = `const PI = 3.14;`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "PI");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.VARIABLE);
    });

    it("extracts let/var variables", () => {
      const code1 = `let x = 1;`;
      const code2 = `var y = 2;`;
      const r1 = adapter.extract(code1, "test.js");
      const r2 = adapter.extract(code2, "test.js");
      assert.equal(r1.symbols[0].name, "x");
      assert.equal(r2.symbols[0].name, "y");
      assert.equal(r1.symbols[0].kind, SYMBOL_KINDS.VARIABLE);
    });

    it("extracts arrow function assigned to const", () => {
      const code = `const multiply = (a, b) => a * b;`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "multiply");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("extracts function expression assigned to const", () => {
      const code = `const divide = function(a, b) { return a / b; };`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "divide");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("extracts TypeScript interface", () => {
      const code = `interface User { name: string; }`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "User");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.INTERFACE);
    });

    it("extracts TypeScript type alias", () => {
      const code = `type UserId = string;`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "UserId");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.TYPE);
    });

    it("extracts TypeScript enum", () => {
      const code = `enum Status { Active, Inactive }`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.symbols[0].name, "Status");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.ENUM);
    });

    it("extracts class methods", () => {
      // Class body must be on separate lines for method detection
      const code = `class User {\n  greet() { return "hi"; }\n  async save() {}\n}`;
      const result = adapter.extract(code, "test.js");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 2);
      assert.ok(methods.some(m => m.name === "greet"));
      assert.ok(methods.some(m => m.name === "save"));
    });

    it("extracts getters and setters", () => {
      const code = `class User {\n  get name() { return this._name; }\n  set name(v) { this._name = v; }\n}`;
      const result = adapter.extract(code, "test.js");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 2);
      assert.ok(methods.some(m => m.name === "name"));
    });
  });

  describe("Comment and string masking", () => {
    it("ignores import in line comment", () => {
      const code = `// import { fake } from './fake';`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports.length, 0);
    });

    it("ignores import in block comment", () => {
      const code = `/* import { fake } from './fake'; */`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports.length, 0);
    });

    it("ignores import in multiline block comment", () => {
      const code = `/*\nimport { fake } from './fake';\n*/`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports.length, 0);
    });

    it("ignores import in string literal", () => {
      const code = `const msg = "import { fake } from './fake';";`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports.length, 0);
    });

    it("ignores import in template literal", () => {
      const code = `const msg = \`import { fake } from './fake';\`;`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports.length, 0);
    });

    it("handles string with escaped quotes", () => {
      const code = `const s = "He said \\"import { x } from 'y'\\"";`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports.length, 0);
    });

    it("handles nested block comments (TypeScript/Haskell/Rust/Swift style)", () => {
      const code = `/* outer /* inner */ outer */`;
      const result = adapter.extract(code, "test.js");
      // Should not crash and should handle gracefully
      assert.ok(Array.isArray(result.diagnostics));
    });

    it("handles unterminated block comment gracefully", () => {
      const code = `/* unterminated\nconst x = 1;`;
      const result = adapter.extract(code, "test.js");
      // Should not crash
      assert.ok(Array.isArray(result.symbols));
    });
  });

  describe("Complex scenarios", () => {
    it("handles multiple imports and exports", () => {
      const code = `
import { a } from './a';
import b from './b';
import * as c from './c';
import './side';

export { x } from './x';
export * from './y';

export function foo() {}
export const BAR = 1;
class Internal {}
`;
      const result = adapter.extract(code, "test.js");

      // a, b, c:*, side, x, y:* = 6 imports
      assert.equal(result.imports.length, 6);
      // foo, BAR, Internal = 3 symbols
      assert.equal(result.symbols.length, 3);
    });

    it("handles mixed ESM and CommonJS", () => {
      const code = `
import { a } from './a';
const b = require('./b');
`;
      const result = adapter.extract(code, "test.js");

      assert.equal(result.imports.length, 2);
      assert.equal(result.imports[0].kind, IMPORT_KINDS.STATIC);
      assert.equal(result.imports[1].kind, IMPORT_KINDS.REQUIRE);
    });

    it("handles exports.property pattern", () => {
      const code = `exports.myFunc = function() {};`;
      const result = adapter.extract(code, "test.js");
      // Our patterns don't specifically extract exports.property as symbols
      // but they shouldn't crash
      assert.ok(Array.isArray(result.symbols));
    });

    it("handles module.exports pattern", () => {
      const code = `module.exports = { foo: 1 };`;
      const result = adapter.extract(code, "test.js");
      assert.ok(Array.isArray(result.symbols));
    });
  });

  describe("Line number accuracy", () => {
    it("reports correct line for import", () => {
      const code = `// comment\nimport { x } from './x';`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports[0].line, 2);
    });

    it("reports correct line for symbol", () => {
      const code = `// comment\nfunction foo() {}`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.symbols[0].startLine, 2);
    });

    it("handles CRLF line endings", () => {
      const code = `import { x } from './x';\r\nfunction foo() {}`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports[0].line, 1);
      assert.equal(result.symbols[0].startLine, 2);
    });
  });

  describe("Determinism", () => {
    it("produces identical output across runs", () => {
      const code = `
import { b } from './b';
import { a } from './a';
function z() {}
function a() {}
`;
      const r1 = adapter.extract(code, "test.js");
      const r2 = adapter.extract(code, "test.js");

      assert.deepEqual(r1, r2);
    });

    it("sorts symbols by line then id", () => {
      const code = `function z() {}\nfunction a() {}`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.symbols[0].name, "z"); // line 1
      assert.equal(result.symbols[1].name, "a"); // line 2
    });

    it("sorts imports by line then id", () => {
      const code = `import { z } from './z';\nimport { a } from './a';`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports[0].specifier, "./z:z"); // line 1
      assert.equal(result.imports[1].specifier, "./a:a"); // line 2
    });
  });

  describe("Edge cases", () => {
    it("handles very long lines", () => {
      const longImport = `import { ${"a".repeat(10000)} } from './mod';`;
      const result = adapter.extract(longImport, "test.js");
      assert.equal(result.imports.length, 1);
    });

    it("handles unicode in identifiers", () => {
      const code = `const 变量 = 1; function 函数() {}`;
      const result = adapter.extract(code, "test.js");
      // Unicode identifiers - our regex uses \w which may not match all unicode
      // Should not crash
      assert.ok(Array.isArray(result.symbols));
    });

    it("handles unicode in strings and comments", () => {
      const code = `// 注释\nconst s = "文本";\nimport { x } from './x';`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.imports.length, 1);
    });

    it("handles switch/case without extracting case as symbol", () => {
      const code = `switch(x) { case 1: break; }`;
      const result = adapter.extract(code, "test.js");
      // case should not be extracted as a symbol
      const hasCase = result.symbols.some(s => s.name === "case");
      assert.equal(hasCase, false);
    });

    it("handles try/catch/finally without extracting as symbols", () => {
      const code = `try {} catch(e) {} finally {}`;
      const result = adapter.extract(code, "test.js");
      const hasCatch = result.symbols.some(s => s.name === "catch");
      const hasFinally = result.symbols.some(s => s.name === "finally");
      assert.equal(hasCatch, false);
      assert.equal(hasFinally, false);
    });

    it("handles class and function definitions as non-branches", () => {
      // Each definition on its own line for proper extraction
      const code = `class A {}\nfunction b() {}`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.symbols.length, 2);
    });

    it("handles arrow functions", () => {
      const code = `const f = () => {};`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.symbols[0].name, "f");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("handles async/await", () => {
      const code = `async function f() { await g(); }`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.symbols[0].name, "f");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("handles ternary operator without extracting as branch", () => {
      const code = `const x = a ? b : c;`;
      const result = adapter.extract(code, "test.js");
      // Ternary is not extracted as a symbol
      assert.equal(result.symbols.length, 1); // only x
    });

    it("handles short-circuit operators without extracting as branches", () => {
      // Each on its own line
      const code = `const x = a && b;\nconst y = c || d;`;
      const result = adapter.extract(code, "test.js");
      assert.equal(result.symbols.length, 2); // x, y
    });
  });
});

describe("TypeScriptAdapter", () => {
  let adapter;

  beforeEach(() => {
    adapter = new TypeScriptAdapter();
  });

  it("inherits from JavaScriptAdapter", () => {
    assert.ok(adapter instanceof JavaScriptAdapter);
  });

  it("has correct language and extensions", () => {
    assert.equal(adapter.language, "typescript");
    assert.deepEqual(adapter.extensions, ["ts", "tsx"]);
  });

  it("parses TypeScript interfaces", () => {
    const code = `export interface User { name: string; }`;
    const result = adapter.extract(code, "test.ts");

    assert.equal(result.symbols.length, 1);
    assert.equal(result.symbols[0].name, "User");
    assert.equal(result.symbols[0].kind, "interface");
    assert.equal(result.symbols[0].exported, true);
  });

  it("parses TypeScript type aliases", () => {
    const code = `type UserId = string | number;`;
    const result = adapter.extract(code, "test.ts");

    assert.equal(result.symbols[0].name, "UserId");
    assert.equal(result.symbols[0].kind, "type");
  });

  it("parses TypeScript enums", () => {
    const code = `enum Status { Active = "active", Inactive = "inactive" }`;
    const result = adapter.extract(code, "test.ts");

    assert.equal(result.symbols[0].name, "Status");
    assert.equal(result.symbols[0].kind, "enum");
  });

  it("parses TSX files", () => {
    const code = `export const Component = () => <div />;`;
    const result = adapter.extract(code, "test.tsx");

    assert.equal(result.symbols[0].name, "Component");
  });

  it("handles abstract classes", () => {
    const code = `abstract class Base { abstract method(): void; }`;
    const result = adapter.extract(code, "test.ts");

    assert.ok(result.symbols.length > 0);
    assert.equal(result.symbols[0].name, "Base");
    assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
  });

  it("handles decorators (class decorators)", () => {
    const code = `@decorator\nclass MyClass {}`;
    const result = adapter.extract(code, "test.ts");

    assert.equal(result.symbols[0].name, "MyClass");
    assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
  });

  it("handles parameter properties", () => {
    const code = `class User { constructor(public name: string) {} }`;
    const result = adapter.extract(code, "test.ts");

    // Should extract the class
    assert.equal(result.symbols[0].name, "User");
  });
});