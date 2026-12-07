/**
 * Tests for the Python parser adapter.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { PythonAdapter } from "../../../src/core/parser/python.js";
import { SYMBOL_KINDS, IMPORT_KINDS, DIAGNOSTIC_SEVERITY } from "../../../src/core/parser/adapter.js";

describe("PythonAdapter", () => {
  let adapter;

  beforeEach(() => {
    adapter = new PythonAdapter();
  });

  describe("basic extraction", () => {
    it("returns empty results for empty file", () => {
      const result = adapter.extract("", "test.py");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
      assert.deepEqual(result.diagnostics, []);
    });

    it("returns empty results for whitespace only", () => {
      const result = adapter.extract("   \n\t\n  ", "test.py");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });

    it("handles files with only comments", () => {
      const code = `# comment\n# another comment\n`;
      const result = adapter.extract(code, "test.py");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });

    it("handles files with only docstrings", () => {
      const code = `"""Module docstring"""\n`;
      const result = adapter.extract(code, "test.py");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });
  });

  describe("import statements", () => {
    it("parses simple import", () => {
      const code = `import os`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "os");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.STATIC);
      assert.equal(result.imports[0].line, 1);
      assert.equal(result.imports[0].external, true);
      assert.equal(result.imports[0].resolved, false);
    });

    it("parses import with alias", () => {
      const code = `import numpy as np`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "numpy");
      assert.equal(result.imports[0].external, true);
    });

    it("parses multiple imports on one line", () => {
      const code = `import os, sys, json`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 3);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["json", "os", "sys"]);
    });

    it("parses multiple imports with aliases", () => {
      const code = `import numpy as np, pandas as pd`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 2);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["numpy", "pandas"]);
    });

    it("parses from import", () => {
      const code = `from os import path`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "os:path");
      assert.equal(result.imports[0].external, true);
    });

    it("parses from import with alias", () => {
      const code = `from os.path import join as join_path`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "os.path:join");
    });

    it("parses from import multiple names", () => {
      const code = `from os import path, environ, getcwd`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 3);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["os:environ", "os:getcwd", "os:path"]);
    });

    it("parses from import with star", () => {
      const code = `from mymodule import *`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "mymodule:*");
      assert.equal(result.imports[0].external, true);
    });

    it("parses relative import (single dot)", () => {
      const code = `from . import utils`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, ".:utils");
      assert.equal(result.imports[0].external, false);
    });

    it("parses relative import with module", () => {
      const code = `from .utils import helper`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, ".utils:helper");
      assert.equal(result.imports[0].external, false);
    });

    it("parses parent package import (double dot)", () => {
      const code = `from .. import config`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "..:config");
      assert.equal(result.imports[0].external, false);
    });

    it("parses parent package import with module", () => {
      const code = `from ..models import User`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "..models:User");
      assert.equal(result.imports[0].external, false);
    });

    it("parses grandparent package import (triple dot)", () => {
      const code = `from ...core import Base`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "...core:Base");
      assert.equal(result.imports[0].external, false);
    });

    it("parses relative import with star", () => {
      const code = `from . import *`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, ".:*");
      assert.equal(result.imports[0].external, false);
    });

    it("parses mixed absolute and relative imports", () => {
      const code = `import os\nfrom .utils import helper\nfrom ..config import settings`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.imports.length, 3);
      assert.equal(result.imports[0].specifier, "os");
      assert.equal(result.imports[0].external, true);
      assert.equal(result.imports[1].specifier, ".utils:helper");
      assert.equal(result.imports[1].external, false);
      assert.equal(result.imports[2].specifier, "..config:settings");
      assert.equal(result.imports[2].external, false);
    });
  });

  describe("symbol extraction", () => {
    it("extracts simple function", () => {
      const code = `def add(a, b):\n    return a + b`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "add");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
      assert.equal(result.symbols[0].startLine, 1);
      assert.equal(result.symbols[0].endLine, 2);
      assert.equal(result.symbols[0].exported, false);
    });

    it("extracts async function", () => {
      const code = `async def fetch():\n    return await get()`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "fetch");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("extracts class", () => {
      const code = `class User:\n    def __init__(self, name):\n        self.name = name`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.symbols.length, 2); // class + __init__ method
      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.name, "User");
      assert.equal(classSym.startLine, 1);
      assert.equal(classSym.endLine, 3);
    });

    it("extracts class methods", () => {
      const code = `class Calculator:\n    def add(self, a, b):\n        return a + b\n    def multiply(self, a, b):\n        return a * b`;
      const result = adapter.extract(code, "test.py");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 2);
      assert.ok(methods.some(m => m.name === "add"));
      assert.ok(methods.some(m => m.name === "multiply"));
    });

    it("extracts module-level variables", () => {
      const code = `VERSION = "1.0.0"\nDEBUG = True\ncount = 0`;
      const result = adapter.extract(code, "test.py");

      const vars = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(vars.length, 3);
      const names = vars.map(v => v.name).sort();
      assert.deepEqual(names, ["DEBUG", "VERSION", "count"]);
    });

    it("does not extract variables inside functions", () => {
      const code = `def foo():\n    local_var = 1\n    return local_var`;
      const result = adapter.extract(code, "test.py");

      const vars = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(vars.length, 0);
    });

    it("does not extract variables inside classes", () => {
      const code = `class Foo:\n    class_attr = 1\n    def method(self):\n        self.instance_attr = 2`;
      const result = adapter.extract(code, "test.py");

      const vars = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(vars.length, 0);
    });

    it("skips dunder variables except __all__", () => {
      const code = `__version__ = "1.0.0"\n__author__ = "Test"\n__all__ = ["foo"]`;
      const result = adapter.extract(code, "test.py");

      const vars = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(vars.length, 0);
    });

    it("extracts type alias (Python 3.10+)", () => {
      const code = `type UserId = int`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "UserId");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.TYPE);
    });

    it("handles decorators on functions", () => {
      const code = `@decorator\ndef func():\n    pass`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "func");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("handles decorators on classes", () => {
      const code = `@dataclass\nclass Point:\n    x: int\n    y: int`;
      const result = adapter.extract(code, "test.py");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.name, "Point");
    });

    it("handles multiple decorators", () => {
      const code = `@decorator1\n@decorator2\n@decorator3\nclass MyClass:\n    pass`;
      const result = adapter.extract(code, "test.py");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.name, "MyClass");
    });

    it("handles class with async methods", () => {
      const code = `class Service:\n    async def start(self):\n        pass\n    async def stop(self):\n        pass`;
      const result = adapter.extract(code, "test.py");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 2);
    });
  });

  describe("__all__ export handling", () => {
    it("marks symbols in __all__ as exported (list)", () => {
      const code = `__all__ = ["foo", "bar"]\n\ndef foo():\n    pass\n\ndef bar():\n    pass\n\ndef internal():\n    pass`;
      const result = adapter.extract(code, "test.py");

      const foo = result.symbols.find(s => s.name === "foo");
      const bar = result.symbols.find(s => s.name === "bar");
      const internal = result.symbols.find(s => s.name === "internal");

      assert.equal(foo.exported, true);
      assert.equal(bar.exported, true);
      assert.equal(internal.exported, false);
    });

    it("marks symbols in __all__ as exported (tuple)", () => {
      const code = `__all__ = ("foo", "bar")\n\ndef foo():\n    pass`;
      const result = adapter.extract(code, "test.py");

      const foo = result.symbols.find(s => s.name === "foo");
      assert.equal(foo.exported, true);
    });

    it("marks class in __all__ as exported", () => {
      const code = `__all__ = ["MyClass"]\n\nclass MyClass:\n    pass`;
      const result = adapter.extract(code, "test.py");

      const cls = result.symbols.find(s => s.name === "MyClass");
      assert.equal(cls.exported, true);
    });

    it("marks variable in __all__ as exported", () => {
      const code = `__all__ = ["CONFIG"]\n\nCONFIG = {}`;
      const result = adapter.extract(code, "test.py");

      const varSym = result.symbols.find(s => s.name === "CONFIG");
      assert.equal(varSym.exported, true);
    });
  });

  describe("comment and string masking", () => {
    it("ignores import in line comment", () => {
      const code = `# import os\nimport sys`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "sys");
    });

    it("ignores import in triple-quoted string", () => {
      const code = `"""import os"""\nimport sys`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "sys");
    });

    it("ignores import in single-quoted string", () => {
      const code = `"import os"\nimport sys`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "sys");
    });

    it("ignores import in double-quoted string", () => {
      const code = `'import os'\nimport sys`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "sys");
    });

    it("handles multiline triple-quoted string", () => {
      const code = `"""\nimport os\nimport sys\n"""\nimport json`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "json");
    });

    it("handles escaped quotes in strings", () => {
      const code = `"He said \\"import os\\""\nimport sys`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "sys");
    });

    it("handles single quotes with escaped quotes", () => {
      const code = `'It\\'s an import'\nimport sys`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "sys");
    });

    it("handles f-strings", () => {
      const code = `f"import {module}"\nimport sys`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "sys");
    });

    it("handles raw strings", () => {
      const code = `r"import os"\nimport sys`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "sys");
    });
  });

  describe("line number accuracy", () => {
    it("reports correct line for import", () => {
      const code = `# comment\nimport os`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports[0].line, 2);
    });

    it("reports correct line for function", () => {
      const code = `# comment\ndef foo():\n    pass`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.symbols[0].startLine, 2);
    });

    it("reports correct line for class", () => {
      const code = `# comment\nclass Foo:\n    pass`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.symbols[0].startLine, 2);
    });

    it("handles CRLF line endings", () => {
      const code = `import os\r\ndef foo():\r\n    pass`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports[0].line, 1);
      assert.equal(result.symbols[0].startLine, 2);
    });
  });

  describe("determinism", () => {
    it("produces identical output across runs", () => {
      const code = `import b\nimport a\ndef z():\n    pass\ndef a():\n    pass`;
      const r1 = adapter.extract(code, "test.py");
      const r2 = adapter.extract(code, "test.py");

      assert.deepEqual(r1, r2);
    });

    it("sorts symbols by line then id", () => {
      const code = `def z():\n    pass\ndef a():\n    pass`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.symbols[0].name, "z"); // line 1
      assert.equal(result.symbols[1].name, "a"); // line 3
    });

    it("sorts imports by line then id", () => {
      const code = `import z\nimport a`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports[0].specifier, "z"); // line 1
      assert.equal(result.imports[1].specifier, "a"); // line 2
    });

    it("sorts from-import names alphabetically", () => {
      const code = `from mod import z, a, m`;
      const result = adapter.extract(code, "test.py");
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["mod:a", "mod:m", "mod:z"]);
    });
  });

  describe("edge cases", () => {
    it("handles empty class", () => {
      const code = `class Empty:\n    pass`;
      const result = adapter.extract(code, "test.py");
      const cls = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(cls);
      assert.equal(cls.name, "Empty");
    });

    it("handles nested class", () => {
      const code = `class Outer:\n    class Inner:\n        pass`;
      const result = adapter.extract(code, "test.py");
      const classes = result.symbols.filter(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.equal(classes.length, 2);
    });

    it("handles nested function", () => {
      const code = `def outer():\n    def inner():\n        pass`;
      const result = adapter.extract(code, "test.py");
      const funcs = result.symbols.filter(s => s.kind === SYMBOL_KINDS.FUNCTION);
      assert.equal(funcs.length, 2);
    });

    it("handles lambda (not extracted as symbol)", () => {
      const code = `f = lambda x: x * 2`;
      const result = adapter.extract(code, "test.py");
      // Lambda assigned to variable - variable is extracted, not lambda
      const vars = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(vars.length, 1);
      assert.equal(vars[0].name, "f");
    });

    it("handles unicode in identifiers", () => {
      const code = `def 函数():\n    pass\n变量 = 1`;
      const result = adapter.extract(code, "test.py");
      // Should not crash
      assert.ok(Array.isArray(result.symbols));
    });

    it("handles unicode in strings and comments", () => {
      const code = `# 注释\ns = "文本"\nimport os`;
      const result = adapter.extract(code, "test.py");
      assert.equal(result.imports.length, 1);
    });

    it("handles very long lines", () => {
      const longImport = `import ${"a".repeat(10000)}`;
      const result = adapter.extract(longImport, "test.py");
      assert.equal(result.imports.length, 1);
    });

    it("handles if __name__ == '__main__' block", () => {
      const code = `def main():\n    pass\n\nif __name__ == "__main__":\n    main()`;
      const result = adapter.extract(code, "test.py");
      // Should extract main function
      const funcs = result.symbols.filter(s => s.kind === SYMBOL_KINDS.FUNCTION);
      assert.equal(funcs.length, 1);
      assert.equal(funcs[0].name, "main");
    });

    it("handles class with __init__ and other methods", () => {
      const code = `class User:\n    def __init__(self, name):\n        self.name = name\n    def greet(self):\n        return f"Hello {self.name}"`;
      const result = adapter.extract(code, "test.py");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 2);
      assert.ok(methods.some(m => m.name === "__init__"));
      assert.ok(methods.some(m => m.name === "greet"));
    });

    it("handles property decorator", () => {
      const code = `class Foo:\n    @property\n    def bar(self):\n        return 1`;
      const result = adapter.extract(code, "test.py");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "bar");
    });

    it("handles classmethod and staticmethod", () => {
      const code = `class Foo:\n    @classmethod\n    def create(cls):\n        return cls()\n    @staticmethod\n    def utility():\n        return 42`;
      const result = adapter.extract(code, "test.py");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 2);
      assert.ok(methods.some(m => m.name === "create"));
      assert.ok(methods.some(m => m.name === "utility"));
    });

    it("handles type hints in function signatures", () => {
      const code = `def add(a: int, b: int) -> int:\n    return a + b`;
      const result = adapter.extract(code, "test.py");

      assert.equal(result.symbols[0].name, "add");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.FUNCTION);
    });

    it("handles type hints in class attributes (Python 3.6+)", () => {
      const code = `class Foo:\n    x: int = 1`;
      const result = adapter.extract(code, "test.py");

      const cls = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(cls);
      assert.equal(cls.name, "Foo");
    });

    it("handles walrus operator (Python 3.8+)", () => {
      const code = `if (n := len(data)) > 10:\n    pass`;
      const result = adapter.extract(code, "test.py");
      // Should not crash, no symbols expected
      assert.ok(Array.isArray(result.symbols));
    });

    it("handles match statement (Python 3.10+)", () => {
      const code = `def handle(x):\n    match x:\n        case 1:\n            return "one"\n        case _:\n            return "other"`;
      const result = adapter.extract(code, "test.py");
      // Should extract handle function
      const funcs = result.symbols.filter(s => s.kind === SYMBOL_KINDS.FUNCTION);
      assert.equal(funcs.length, 1);
      assert.equal(funcs[0].name, "handle");
    });
  });
});