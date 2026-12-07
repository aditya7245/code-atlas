/**
 * Tests for the Go parser adapter.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { GoAdapter } from "../../../src/core/parser/go.js";
import { SYMBOL_KINDS, IMPORT_KINDS, DIAGNOSTIC_SEVERITY } from "../../../src/core/parser/adapter.js";

describe("GoAdapter", () => {
  let adapter;

  beforeEach(() => {
    adapter = new GoAdapter();
  });

  describe("basic properties", () => {
    it("has correct language and extensions", () => {
      assert.equal(adapter.language, "go");
      assert.deepEqual(adapter.extensions, ["go"]);
    });
  });

  describe("basic extraction", () => {
    it("returns empty results for empty file", () => {
      const result = adapter.extract("", "test.go");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
      assert.deepEqual(result.diagnostics, []);
    });

    it("returns empty results for whitespace only", () => {
      const result = adapter.extract("   \n\t\n  ", "test.go");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });

    it("handles files with only comments", () => {
      const code = `// comment\n/* block */\n`;
      const result = adapter.extract(code, "test.go");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });
  });

  describe("package declaration", () => {
    it("extracts package name", () => {
      const code = `package main`;
      const result = adapter.extract(code, "test.go");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });

    it("handles package with imports", () => {
      const code = `package main\n\nimport "fmt"`;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "fmt");
      assert.equal(result.imports[0].external, true);
    });
  });

  describe("import statements", () => {
    it("parses single import", () => {
      const code = `package main\n\nimport "fmt"`;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "fmt");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.STATIC);
      assert.equal(result.imports[0].line, 3);
      assert.equal(result.imports[0].external, true);
      assert.equal(result.imports[0].resolved, false);
    });

    it("parses multiple single imports", () => {
      const code = `package main\n\nimport "fmt"\nimport "os"`;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.imports.length, 2);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["fmt", "os"]);
    });

    it("parses import block", () => {
      const code = `package main\n\nimport (\n\t"fmt"\n\t"os"\n)`;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.imports.length, 2);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["fmt", "os"]);
    });

    it("parses import block with aliases", () => {
      const code = `package main\n\nimport (\n\tf "fmt"\n\toslib "os"\n)`;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.imports.length, 2);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["fmt", "os"]);
      // Check alias is in resolution
      assert.ok(result.imports.some(i => i.resolution.alias === "f"));
      assert.ok(result.imports.some(i => i.resolution.alias === "oslib"));
    });

    it("parses relative imports", () => {
      const code = `package main\n\nimport "./local"`;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "./local");
      assert.equal(result.imports[0].external, false);
    });

    it("parses standard library imports as external", () => {
      const code = `package main\n\nimport (\n\t"net/http"\n\t"encoding/json"\n)`;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.imports.length, 2);
      assert.ok(result.imports.every(i => i.external === true));
    });

    it("parses third-party imports as external", () => {
      const code = `package main\n\nimport "github.com/gin-gonic/gin"`;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "github.com/gin-gonic/gin");
      assert.equal(result.imports[0].external, true);
    });
  });

  describe("function declarations", () => {
    it("parses simple function", () => {
      const code = `package main\n\nfunc hello() {}` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "hello");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("parses exported function", () => {
      const code = `package main\n\nfunc Hello() {}` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "Hello");
      assert.equal(result.symbols[0].exported, true); // uppercase
    });

    it("parses function with parameters", () => {
      const code = `package main\n\nfunc add(a int, b int) int { return a + b }` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "add");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("parses function with multiple return values", () => {
      const code = `package main\n\nfunc div(a, b int) (int, error) { return a / b, nil }` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "div");
    });

    it("parses variadic function", () => {
      const code = `package main\n\nfunc sum(nums ...int) int { return 0 }` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "sum");
    });

    it("parses init function", () => {
      const code = `package main\n\nfunc init() {}` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "init");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("parses main function", () => {
      const code = `package main\n\nfunc main() {}` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "main");
    });
  });

  describe("method declarations", () => {
    it("parses method with value receiver", () => {
      const code = `package main\n\nfunc (u User) Name() string { return u.name }` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "Name");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.METHOD);
      assert.equal(result.symbols[0].exported, true);
    });

    it("parses method with pointer receiver", () => {
      const code = `package main\n\nfunc (u *User) SetName(name string) { u.name = name }` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "SetName");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.METHOD);
    });

    it("parses method with multiple receiver fields", () => {
      const code = `package main\n\nfunc (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {}` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "ServeHTTP");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.METHOD);
    });
  });

  describe("type declarations", () => {
    it("parses struct type", () => {
      const code = `package main\n\ntype User struct {\n\tName string\n\tAge int\n}` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "User");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
      assert.equal(result.symbols[0].exported, true);
    });

    it("parses interface type", () => {
      const code = `package main\n\ntype Reader interface {\n\tRead(p []byte) (n int, err error)\n}` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "Reader");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.INTERFACE);
    });

    it("parses type alias (Go 1.9+)", () => {
      const code = `package main\n\ntype MyInt = int` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "MyInt");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.TYPE);
    });

    it("parses type definition (named type)", () => {
      const code = `package main\n\ntype MyInt int` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "MyInt");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.TYPE);
    });

    it("parses function type", () => {
      const code = `package main\n\ntype Handler func(http.ResponseWriter, *http.Request)` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "Handler");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.TYPE);
    });

    it("parses unexported type", () => {
      const code = `package main\n\ntype internal struct {}` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "internal");
      assert.equal(result.symbols[0].exported, false);
    });
  });

  describe("variable declarations", () => {
    it("parses single variable declaration", () => {
      const code = `package main\n\nvar version = "1.0.0"` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "version");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.VARIABLE);
      assert.equal(result.symbols[0].exported, false);
    });

    it("parses exported variable", () => {
      const code = `package main\n\nvar Version = "1.0.0"` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "Version");
      assert.equal(result.symbols[0].exported, true);
    });

    it("parses typed variable declaration", () => {
      const code = `package main\n\nvar count int = 42` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "count");
    });

    it("parses variable block", () => {
      const code = `package main\n\nvar (\n\tname string\n\tage int = 30\n\tconfig = Config{}\n)` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols.length, 3);
      const names = result.symbols.map(s => s.name).sort();
      assert.deepEqual(names, ["age", "config", "name"]);
      assert.ok(result.symbols.every(s => s.kind === SYMBOL_KINDS.VARIABLE));
    });

    it("skips variables inside functions", () => {
      const code = `package main\n\nfunc foo() {\n\tvar local = 1\n}` ;
      const result = adapter.extract(code, "test.go");

      // Should only find the function, not the local variable
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "foo");
    });

    it("parses unexported variables in block", () => {
      const code = `package main\n\nvar (\n\tinternal = 1\n\tPublic = 2\n)` ;
      const result = adapter.extract(code, "test.go");

      const internal = result.symbols.find(s => s.name === "internal");
      const publicVar = result.symbols.find(s => s.name === "Public");
      assert.equal(internal.exported, false);
      assert.equal(publicVar.exported, true);
    });
  });

  describe("constant declarations", () => {
    it("parses single constant declaration", () => {
      const code = `package main\n\nconst Pi = 3.14` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "Pi");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CONSTANT);
      assert.equal(result.symbols[0].exported, true);
    });

    it("parses typed constant", () => {
      const code = `package main\n\nconst MaxInt int = 100` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols[0].name, "MaxInt");
    });

    it("parses constant block", () => {
      const code = `package main\n\nconst (\n\tStatusOK = 200\n\tStatusNotFound = 404\n\tinternalCode = 500\n)` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols.length, 3);
      const names = result.symbols.map(s => s.name).sort();
      assert.deepEqual(names, ["StatusNotFound", "StatusOK", "internalCode"]);
      assert.ok(result.symbols.every(s => s.kind === SYMBOL_KINDS.CONSTANT));
    });

    it("parses iota constants", () => {
      const code = `package main\n\nconst (\n\tA = iota\n\tB\n\tC\n)` ;
      const result = adapter.extract(code, "test.go");

      assert.equal(result.symbols.length, 3);
      const names = result.symbols.map(s => s.name).sort();
      assert.deepEqual(names, ["A", "B", "C"]);
    });

    it("skips constants inside functions", () => {
      const code = `package main\n\nfunc foo() {\n\tconst local = 1\n}` ;
      const result = adapter.extract(code, "test.go");

      // Should only find the function
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "foo");
    });
  });

  describe("comment and string masking", () => {
    it("ignores import in line comment", () => {
      const code = `package main\n\n// import "fake"\nimport "fmt"` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "fmt");
    });

    it("ignores import in block comment", () => {
      const code = `package main\n\n/* import "fake" */\nimport "fmt"` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "fmt");
    });

    it("ignores import in multi-line block comment", () => {
      const code = `package main\n\n/*\nimport "fake"\n*/\nimport "fmt"` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "fmt");
    });

    it("ignores symbols in string literals", () => {
      const code = `package main\n\nconst msg = "func fake() {}"\nfunc Real() {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "Real");
    });

    it("ignores symbols in raw string literals", () => {
      const code = `package main\n\nconst msg = \`func fake() {}\`\nfunc Real() {}` ;
      const result = adapter.extract(code, "test.go");
      // const msg is extracted as a constant, Real as a function
      // The func inside the raw string should be ignored
      assert.equal(result.symbols.length, 2);
      const names = result.symbols.map(s => s.name).sort();
      assert.deepEqual(names, ["Real", "msg"]);
    });

    it("ignores symbols in rune literals", () => {
      const code = `package main\n\nconst c = 'f'\nfunc Real() {}` ;
      const result = adapter.extract(code, "test.go");
      // const c is extracted as a constant, Real as a function
      assert.equal(result.symbols.length, 2);
      const names = result.symbols.map(s => s.name).sort();
      assert.deepEqual(names, ["Real", "c"]);
    });

    it("handles escaped quotes in strings", () => {
      const code = `package main\n\nconst s = "He said \\"func fake() {}\\""\nfunc Real() {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "Real");
    });

    it("handles nested block comments", () => {
      const code = `package main\n\n/* outer /* inner */ outer */\nfunc Real() {}` ;
      const result = adapter.extract(code, "test.go");
      // Should not crash and should handle gracefully
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "Real");
    });
  });

  describe("complex scenarios", () => {
    it("handles complete file with package, imports, types, functions", () => {
      const code = `package main

import (
	"fmt"
	"os"
)

type User struct {
	Name string
}

func (u User) Greet() {
	fmt.Println(u.Name)
}

func main() {
	u := User{Name: "test"}
	u.Greet()
}` ;
      const result = adapter.extract(code, "test.go");

      // 1 type, 1 method, 1 function, 2 imports = 3 symbols, 2 imports
      assert.equal(result.symbols.length, 3);
      const names = result.symbols.map(s => s.name).sort();
      assert.deepEqual(names, ["Greet", "User", "main"]);

      assert.equal(result.imports.length, 2);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["fmt", "os"]);
    });

    it("handles multiple types and functions", () => {
      const code = `package main

type A struct {}
type B interface {}
type C = int

func f1() {}
func f2() {}
func (a A) m1() {}
func (b B) m2() {}` ;
      const result = adapter.extract(code, "test.go");

      // 3 types (A struct, B interface, C alias) + 2 functions + 2 methods = 7
      assert.equal(result.symbols.length, 7);
      const types = result.symbols.filter(s => s.kind !== SYMBOL_KINDS.FUNCTION && s.kind !== SYMBOL_KINDS.METHOD);
      const funcs = result.symbols.filter(s => s.kind === SYMBOL_KINDS.FUNCTION);
      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(types.length, 3);
      assert.equal(funcs.length, 2);
      assert.equal(methods.length, 2);
    });
  });

  describe("line number accuracy", () => {
    it("reports correct line for import", () => {
      const code = `package main\n\n// comment\nimport "fmt"` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports[0].line, 4);
    });

    it("reports correct line for function", () => {
      const code = `package main\n\n// comment\nfunc foo() {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols[0].startLine, 4);
    });

    it("reports correct line for type", () => {
      const code = `package main\n\n// comment\ntype Foo struct {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols[0].startLine, 4);
    });

    it("reports correct line for variable", () => {
      const code = `package main\n\n// comment\nvar x = 1` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols[0].startLine, 4);
    });

    it("reports correct line for constant", () => {
      const code = `package main\n\n// comment\nconst X = 1` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols[0].startLine, 4);
    });

    it("handles CRLF line endings", () => {
      const code = `package main\r\n\r\nimport "fmt"\r\nfunc foo() {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports[0].line, 3);
      assert.equal(result.symbols[0].startLine, 4);
    });
  });

  describe("determinism", () => {
    it("produces identical output across runs", () => {
      const code = `package main

import (
	"b"
	"a"
)

func z() {}
func a() {}
` ;
      const r1 = adapter.extract(code, "test.go");
      const r2 = adapter.extract(code, "test.go");

      assert.deepEqual(r1, r2);
    });

    it("sorts symbols by line then id", () => {
      const code = `package main\nfunc z() {}\nfunc a() {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols[0].name, "z"); // line 2
      assert.equal(result.symbols[1].name, "a"); // line 3
    });

    it("sorts imports by line then id", () => {
      const code = `package main\nimport "z"\nimport "a"` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports[0].specifier, "z"); // line 2
      assert.equal(result.imports[1].specifier, "a"); // line 3
    });

    it("sorts imports in block by line then id", () => {
      const code = `package main\nimport (\n\t"z"\n\t"a"\n)` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports[0].specifier, "z"); // line 3
      assert.equal(result.imports[1].specifier, "a"); // line 4
    });
  });

  describe("edge cases", () => {
    it("handles very long lines", () => {
      const longImport = `package main\n\nimport "github.com/${"a".repeat(10000)}"` ;
      const result = adapter.extract(longImport, "test.go");
      assert.equal(result.imports.length, 1);
    });

    it("handles unicode in identifiers", () => {
      const code = `package main\n\nvar 变量 = 1\nfunc 函数() {}` ;
      const result = adapter.extract(code, "test.go");
      // Go identifiers must start with letter or underscore
      // Unicode letters are valid in Go
      // Should not crash
      assert.ok(Array.isArray(result.symbols));
    });

    it("handles unicode in strings and comments", () => {
      const code = `package main\n\n// 注释\nconst s = "文本"\nimport "fmt"` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.imports.length, 1);
    });

    it("handles embedded struct fields", () => {
      const code = `package main\n\ntype User struct {\n\tName string\n\tEmail\n}` ;
      const result = adapter.extract(code, "test.go");
      // Embedded field "Email" - treated as part of struct, not a separate symbol
      // The struct itself should be extracted
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "User");
    });

    it("handles blank identifier", () => {
      const code = `package main\n\nimport _ "github.com/lib/pq"` ;
      const result = adapter.extract(code, "test.go");
      // Blank import - should still extract the import path
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "github.com/lib/pq");
    });

    it("handles init and main in same package", () => {
      const code = `package main\n\nfunc init() {}\nfunc main() {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols.length, 2);
      const names = result.symbols.map(s => s.name).sort();
      assert.deepEqual(names, ["init", "main"]);
    });

    it("handles function with multiple statements", () => {
      const code = `package main\n\nfunc foo() {\n\tx := 1\n\ty := 2\n\treturn x + y\n}` ;
      const result = adapter.extract(code, "test.go");
      // Should only extract the function, not local variables
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "foo");
    });

    it("handles empty struct and interface", () => {
      const code = `package main\n\ntype Empty struct {}\ntype EmptyInterface interface {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols.length, 2);
    });

    it("handles type switch in function (not extracted as symbol)", () => {
      const code = `package main\n\nfunc foo() {\n\tswitch x.(type) {\n\tcase int:\n\t}\n}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "foo");
    });

    it("handles select statement (not extracted as symbol)", () => {
      const code = `package main\n\nfunc foo() {\n\tselect {\n\tcase x := <-ch:\n\t}\n}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "foo");
    });

    it("handles go keyword (not extracted as symbol)", () => {
      const code = `package main\n\nfunc foo() {\n\tgo bar()\n}\nfunc bar() {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols.length, 2);
      const names = result.symbols.map(s => s.name).sort();
      assert.deepEqual(names, ["bar", "foo"]);
    });

    it("handles defer keyword (not extracted as symbol)", () => {
      const code = `package main\n\nfunc foo() {\n\tdefer bar()\n}\nfunc bar() {}` ;
      const result = adapter.extract(code, "test.go");
      assert.equal(result.symbols.length, 2);
    });
  });

  describe("export detection", () => {
    it("marks exported functions correctly", () => {
      const code = `package main\n\nfunc Public() {}\nfunc private() {}` ;
      const result = adapter.extract(code, "test.go");
      const pub = result.symbols.find(s => s.name === "Public");
      const priv = result.symbols.find(s => s.name === "private");
      assert.equal(pub.exported, true);
      assert.equal(priv.exported, false);
    });

    it("marks exported types correctly", () => {
      const code = `package main\n\ntype Public struct {}\ntype private struct {}` ;
      const result = adapter.extract(code, "test.go");
      const pub = result.symbols.find(s => s.name === "Public");
      const priv = result.symbols.find(s => s.name === "private");
      assert.equal(pub.exported, true);
      assert.equal(priv.exported, false);
    });

    it("marks exported variables correctly", () => {
      const code = `package main\n\nvar Public = 1\nvar private = 2` ;
      const result = adapter.extract(code, "test.go");
      const pub = result.symbols.find(s => s.name === "Public");
      const priv = result.symbols.find(s => s.name === "private");
      assert.equal(pub.exported, true);
      assert.equal(priv.exported, false);
    });

    it("marks exported constants correctly", () => {
      const code = `package main\n\nconst Public = 1\nconst private = 2` ;
      const result = adapter.extract(code, "test.go");
      const pub = result.symbols.find(s => s.name === "Public");
      const priv = result.symbols.find(s => s.name === "private");
      assert.equal(pub.exported, true);
      assert.equal(priv.exported, false);
    });

    it("marks exported methods correctly", () => {
      const code = `package main\n\ntype T struct {}\nfunc (t T) Public() {}\nfunc (t T) private() {}` ;
      const result = adapter.extract(code, "test.go");
      const pub = result.symbols.find(s => s.name === "Public");
      const priv = result.symbols.find(s => s.name === "private");
      assert.equal(pub.exported, true);
      assert.equal(priv.exported, false);
    });
  });
});