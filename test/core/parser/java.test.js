/**
 * Tests for the Java parser adapter.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { JavaAdapter } from "../../../src/core/parser/java.js";
import { SYMBOL_KINDS, IMPORT_KINDS, DIAGNOSTIC_SEVERITY } from "../../../src/core/parser/adapter.js";

describe("JavaAdapter", () => {
  let adapter;

  beforeEach(() => {
    adapter = new JavaAdapter();
  });

  describe("basic extraction", () => {
    it("returns empty results for empty file", () => {
      const result = adapter.extract("", "Test.java");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
      assert.deepEqual(result.diagnostics, []);
    });

    it("returns empty results for whitespace only", () => {
      const result = adapter.extract("   \n\t\n  ", "Test.java");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });

    it("handles files with only comments", () => {
      const code = `// comment\n/* another comment */\n`;
      const result = adapter.extract(code, "Test.java");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });

    it("handles files with only javadoc", () => {
      const code = `/**\n * Javadoc comment\n */\n`;
      const result = adapter.extract(code, "Test.java");
      assert.deepEqual(result.symbols, []);
      assert.deepEqual(result.imports, []);
    });
  });

  describe("package declaration", () => {
    it("extracts package name", () => {
      const code = `package com.example.project;\n\npublic class Test {}`;
      const result = adapter.extract(code, "Test.java");
      // Package is not exposed as a symbol/import currently, but parsing should not fail
      assert.ok(result.symbols.length >= 1);
    });

    it("handles package with multiple segments", () => {
      const code = `package org.springframework.boot.autoconfigure;\n\npublic class App {}`;
      const result = adapter.extract(code, "App.java");
      assert.ok(result.symbols.length >= 1);
    });
  });

  describe("import statements", () => {
    it("parses simple import", () => {
      const code = `import java.util.List;`;
      const result = adapter.extract(code, "Test.java");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.util.List");
      assert.equal(result.imports[0].kind, IMPORT_KINDS.STATIC);
      assert.equal(result.imports[0].line, 1);
      assert.equal(result.imports[0].external, true);
      assert.equal(result.imports[0].resolved, false);
    });

    it("parses import with wildcard (on-demand)", () => {
      const code = `import java.util.*;`;
      const result = adapter.extract(code, "Test.java");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.util.*");
      assert.equal(result.imports[0].resolution.isOnDemand, true);
    });

    it("parses multiple imports", () => {
      const code = `import java.util.List;\nimport java.util.Map;\nimport java.util.Set;`;
      const result = adapter.extract(code, "Test.java");

      assert.equal(result.imports.length, 3);
      const specs = result.imports.map(i => i.specifier).sort();
      assert.deepEqual(specs, ["java.util.List", "java.util.Map", "java.util.Set"]);
    });

    it("parses static import", () => {
      const code = `import static java.util.Collections.emptyList;`;
      const result = adapter.extract(code, "Test.java");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.util.Collections.emptyList");
      assert.equal(result.imports[0].resolution.isStatic, true);
    });

    it("parses static import with wildcard", () => {
      const code = `import static java.lang.Math.*;`;
      const result = adapter.extract(code, "Test.java");

      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.lang.Math.*");
      assert.equal(result.imports[0].resolution.isStatic, true);
      assert.equal(result.imports[0].resolution.isOnDemand, true);
    });

    it("parses mixed regular and static imports", () => {
      const code = `import java.util.List;\nimport static java.util.Collections.emptyList;`;
      const result = adapter.extract(code, "Test.java");

      assert.equal(result.imports.length, 2);
      assert.equal(result.imports[0].specifier, "java.util.List");
      assert.equal(result.imports[0].resolution.isStatic, undefined);
      assert.equal(result.imports[1].specifier, "java.util.Collections.emptyList");
      assert.equal(result.imports[1].resolution.isStatic, true);
    });

    it("ignores import in line comment", () => {
      const code = `// import java.util.List;\nimport java.util.Map;`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.util.Map");
    });

    it("ignores import in block comment", () => {
      const code = `/* import java.util.List; */\nimport java.util.Map;`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.util.Map");
    });

    it("ignores import in string literal", () => {
      const code = `String s = "import java.util.List;";\nimport java.util.Map;`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.util.Map");
    });

    it("ignores import in char literal", () => {
      const code = `char c = ';';\nimport java.util.List;`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.util.List");
    });

    it("handles text blocks (Java 15+)", () => {
      const code = `String s = """\nimport java.util.List;\n""";\nimport java.util.Map;`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].specifier, "java.util.Map");
    });
  });

  describe("symbol extraction - classes", () => {
    it("extracts simple public class", () => {
      const code = `public class MyClass {}`;
      const result = adapter.extract(code, "MyClass.java");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "MyClass");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
      assert.equal(result.symbols[0].startLine, 1);
      assert.equal(result.symbols[0].exported, true);
    });

    it("extracts package-private class", () => {
      const code = `class MyClass {}`;
      const result = adapter.extract(code, "MyClass.java");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "MyClass");
      assert.equal(result.symbols[0].exported, false);
    });

    it("extracts abstract class", () => {
      const code = `public abstract class AbstractBase {}`;
      const result = adapter.extract(code, "AbstractBase.java");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "AbstractBase");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
      assert.equal(result.symbols[0].exported, true);
    });

    it("extracts final class", () => {
      const code = `public final class FinalClass {}`;
      const result = adapter.extract(code, "FinalClass.java");

      assert.equal(result.symbols[0].name, "FinalClass");
      assert.equal(result.symbols[0].exported, true);
    });

    it("extracts class with generics", () => {
      const code = `public class Box<T> {}`;
      const result = adapter.extract(code, "Box.java");

      assert.equal(result.symbols[0].name, "Box");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
    });

    it("extracts class extending another class", () => {
      const code = `public class Child extends Parent {}`;
      const result = adapter.extract(code, "Child.java");

      assert.equal(result.symbols[0].name, "Child");
    });

    it("extracts class implementing interfaces", () => {
      const code = `public class Impl implements Serializable, Cloneable {}`;
      const result = adapter.extract(code, "Impl.java");

      assert.equal(result.symbols[0].name, "Impl");
    });

    it("extracts sealed class (Java 17+)", () => {
      const code = `public sealed class Shape permits Circle, Square {}`;
      const result = adapter.extract(code, "Shape.java");

      assert.equal(result.symbols[0].name, "Shape");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.CLASS);
    });

    it("extracts non-sealed class", () => {
      const code = `public non-sealed class Circle extends Shape {}`;
      const result = adapter.extract(code, "Circle.java");

      assert.equal(result.symbols[0].name, "Circle");
    });
  });

  describe("symbol extraction - interfaces", () => {
    it("extracts simple interface", () => {
      const code = `public interface MyInterface {}`;
      const result = adapter.extract(code, "MyInterface.java");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "MyInterface");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.INTERFACE);
      assert.equal(result.symbols[0].exported, true);
    });

    it("extracts interface with generics", () => {
      const code = `public interface List<E> {}`;
      const result = adapter.extract(code, "List.java");

      assert.equal(result.symbols[0].name, "List");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.INTERFACE);
    });

    it("extracts interface extending other interfaces", () => {
      const code = `public interface List<E> extends Collection<E> {}`;
      const result = adapter.extract(code, "List.java");

      assert.equal(result.symbols[0].name, "List");
    });

    it("extracts functional interface annotation", () => {
      const code = `@FunctionalInterface\npublic interface Runnable { void run(); }`;
      const result = adapter.extract(code, "Runnable.java");

      assert.equal(result.symbols[0].name, "Runnable");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.INTERFACE);
    });
  });

  describe("symbol extraction - enums", () => {
    it("extracts simple enum", () => {
      const code = `public enum Color { RED, GREEN, BLUE }`;
      const result = adapter.extract(code, "Color.java");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "Color");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.ENUM);
      assert.equal(result.symbols[0].exported, true);
    });

    it("extracts enum with methods", () => {
      const code = `public enum Status {\n    ACTIVE, INACTIVE;\n    public String label() { return name(); }\n}`;
      const result = adapter.extract(code, "Status.java");

      const enumSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.ENUM);
      assert.ok(enumSym);
      assert.equal(enumSym.name, "Status");
      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "label");
    });
  });

  describe("symbol extraction - records (Java 16+)", () => {
    it("extracts simple record", () => {
      const code = `public record Point(int x, int y) {}`;
      const result = adapter.extract(code, "Point.java");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "Point");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.TYPE);
      assert.equal(result.symbols[0].exported, true);
    });

    it("extracts record with methods", () => {
      const code = `public record User(String name, int age) {\n    public boolean isAdult() { return age >= 18; }\n}`;
      const result = adapter.extract(code, "User.java");

      const recordSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.TYPE);
      assert.ok(recordSym);
      assert.equal(recordSym.name, "User");
      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "isAdult");
    });
  });

  describe("symbol extraction - annotations", () => {
    it("extracts annotation type", () => {
      const code = `public @interface MyAnnotation {}`;
      const result = adapter.extract(code, "MyAnnotation.java");

      assert.equal(result.symbols.length, 1);
      assert.equal(result.symbols[0].name, "MyAnnotation");
      assert.equal(result.symbols[0].kind, SYMBOL_KINDS.INTERFACE);
      assert.equal(result.symbols[0].exported, true);
    });

    it("extracts annotation with elements", () => {
      const code = `public @interface Config {\n    String value() default "";\n    int count() default 1;\n}`;
      const result = adapter.extract(code, "Config.java");

      const annSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.INTERFACE);
      assert.ok(annSym);
      assert.equal(annSym.name, "Config");
    });
  });

  describe("symbol extraction - methods", () => {
    it("extracts public method", () => {
      const code = `public class Service {\n    public void doWork() {}\n}`;
      const result = adapter.extract(code, "Service.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "doWork");
      assert.equal(methods[0].exported, true);
    });

    it("extracts private method", () => {
      const code = `public class Service {\n    private void helper() {}\n}`;
      const result = adapter.extract(code, "Service.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "helper");
      assert.equal(methods[0].exported, false);
    });

    it("extracts protected method", () => {
      const code = `public class Service {\n    protected void internal() {}\n}`;
      const result = adapter.extract(code, "Service.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods[0].exported, false);
    });

    it("extracts static method", () => {
      const code = `public class Utils {\n    public static String format() { return ""; }\n}`;
      const result = adapter.extract(code, "Utils.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "format");
      assert.equal(methods[0].exported, true);
    });

    it("extracts method with parameters", () => {
      const code = `public class Service {\n    public int add(int a, int b) { return a + b; }\n}`;
      const result = adapter.extract(code, "Service.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods[0].name, "add");
    });

    it("extracts method with generics", () => {
      const code = `public class Service {\n    public <T> T identity(T t) { return t; }\n}`;
      const result = adapter.extract(code, "Service.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods[0].name, "identity");
    });

    it("extracts abstract method", () => {
      const code = `public abstract class Base {\n    public abstract void execute();\n}`;
      const result = adapter.extract(code, "Base.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "execute");
    });

    it("extracts method with annotations", () => {
      const code = `public class Service {\n    @Override\n    public String toString() { return ""; }\n}`;
      const result = adapter.extract(code, "Service.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "toString");
    });

    it("extracts multiple methods", () => {
      const code = `public class Service {\n    public void a() {}\n    public void b() {}\n    private void c() {}\n}`;
      const result = adapter.extract(code, "Service.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 3);
      const names = methods.map(m => m.name).sort();
      assert.deepEqual(names, ["a", "b", "c"]);
    });

    it("extracts constructor", () => {
      const code = `public class MyClass {\n    public MyClass() {}\n    public MyClass(String name) {}\n}`;
      const result = adapter.extract(code, "MyClass.java");

      // Constructors are not extracted as separate symbols (they're identified by name matching class)
      // but the class itself is extracted
      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.name, "MyClass");
    });

    it("does not extract constructor as method", () => {
      const code = `public class MyClass {\n    public MyClass() {}\n    public void myMethod() {}\n}`;
      const result = adapter.extract(code, "MyClass.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      // Should only have myMethod, not the constructor
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "myMethod");
    });
  });

  describe("symbol extraction - fields", () => {
    it("extracts public field", () => {
      const code = `public class Config {\n    public String name = "test";\n}`;
      const result = adapter.extract(code, "Config.java");

      const fields = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(fields.length, 1);
      assert.equal(fields[0].name, "name");
      assert.equal(fields[0].exported, true);
    });

    it("extracts private field", () => {
      const code = `public class Config {\n    private int count = 0;\n}`;
      const result = adapter.extract(code, "Config.java");

      const fields = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(fields.length, 1);
      assert.equal(fields[0].name, "count");
      assert.equal(fields[0].exported, false);
    });

    it("extracts static field", () => {
      const code = `public class Config {\n    public static final String CONSTANT = "value";\n}`;
      const result = adapter.extract(code, "Config.java");

      const fields = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(fields.length, 1);
      assert.equal(fields[0].name, "CONSTANT");
      assert.equal(fields[0].exported, true);
    });

    it("extracts multiple fields in one declaration", () => {
      const code = `public class Config {\n    private int x, y, z;\n}`;
      const result = adapter.extract(code, "Config.java");

      const fields = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(fields.length, 3);
      const names = fields.map(f => f.name).sort();
      assert.deepEqual(names, ["x", "y", "z"]);
    });

    it("extracts fields with annotations", () => {
      const code = `public class Entity {\n    @Id\n    private Long id;\n    @Column\n    private String name;\n}`;
      const result = adapter.extract(code, "Entity.java");

      const fields = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(fields.length, 2);
      const names = fields.map(f => f.name).sort();
      assert.deepEqual(names, ["id", "name"]);
    });

    it("extracts final field", () => {
      const code = `public class Config {\n    public final String VERSION = "1.0";\n}`;
      const result = adapter.extract(code, "Config.java");

      const fields = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(fields.length, 1);
      assert.equal(fields[0].name, "VERSION");
      assert.equal(fields[0].exported, true);
    });

    it("extracts transient and volatile fields", () => {
      const code = `public class State {\n    private transient int cache;\n    private volatile boolean flag;\n}`;
      const result = adapter.extract(code, "State.java");

      const fields = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.equal(fields.length, 2);
      const names = fields.map(f => f.name).sort();
      assert.deepEqual(names, ["cache", "flag"]);
    });
  });

  describe("nested classes", () => {
    it("extracts static nested class", () => {
      const code = `public class Outer {\n    public static class Inner {}\n}`;
      const result = adapter.extract(code, "Outer.java");

      const classes = result.symbols.filter(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.equal(classes.length, 2);
      const names = classes.map(c => c.name).sort();
      assert.deepEqual(names, ["Inner", "Outer"]);
    });

    it("extracts inner class", () => {
      const code = `public class Outer {\n    public class Inner {}\n}`;
      const result = adapter.extract(code, "Outer.java");

      const classes = result.symbols.filter(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.equal(classes.length, 2);
    });

    it("extracts anonymous class (not as separate symbol)", () => {
      const code = `public class Test {\n    Runnable r = new Runnable() {\n        public void run() {}\n    };\n}`;
      const result = adapter.extract(code, "Test.java");

      // Anonymous classes are not extracted as separate symbols
      const classes = result.symbols.filter(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.equal(classes.length, 1);
      assert.equal(classes[0].name, "Test");
    });

    it("extracts local class inside method (not as separate symbol)", () => {
      const code = `public class Test {\n    public void method() {\n        class Local {}\n    }\n}`;
      const result = adapter.extract(code, "Test.java");

      // Local classes are not extracted
      const classes = result.symbols.filter(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.equal(classes.length, 1);
      assert.equal(classes[0].name, "Test");
    });
  });

  describe("annotations on classes", () => {
    it("marks class with @Component as exported", () => {
      const code = `@Component\nclass MyService {}`;
      const result = adapter.extract(code, "MyService.java");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.exported, true);
    });

    it("marks class with @Service as exported", () => {
      const code = `@Service\nclass MyService {}`;
      const result = adapter.extract(code, "MyService.java");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.exported, true);
    });

    it("marks class with @Entity as exported", () => {
      const code = `@Entity\nclass User {}`;
      const result = adapter.extract(code, "User.java");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.exported, true);
    });

    it("marks class with @RestController as exported", () => {
      const code = `@RestController\nclass ApiController {}`;
      const result = adapter.extract(code, "ApiController.java");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.exported, true);
    });

    it("handles multiple annotations on class", () => {
      const code = `@Component\n@Service\nclass MyService {}`;
      const result = adapter.extract(code, "MyService.java");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.exported, true);
    });
  });

  describe("line number accuracy", () => {
    it("reports correct line for import", () => {
      const code = `// comment\nimport java.util.List;`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports[0].line, 2);
    });

    it("reports correct line for class", () => {
      const code = `// comment\npublic class Test {}`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.symbols[0].startLine, 2);
    });

    it("reports correct line for method", () => {
      const code = `public class Test {\n    // comment\n    public void method() {}\n}`;
      const result = adapter.extract(code, "Test.java");
      const method = result.symbols.find(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.ok(method);
      assert.equal(method.startLine, 3);
    });

    it("reports correct line for field", () => {
      const code = `public class Test {\n    // comment\n    private int field;\n}`;
      const result = adapter.extract(code, "Test.java");
      const field = result.symbols.find(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.ok(field);
      assert.equal(field.startLine, 3);
    });

    it("handles CRLF line endings", () => {
      const code = `import java.util.List;\r\npublic class Test {\r\n    public void method() {}\r\n}`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports[0].line, 1);
      assert.equal(result.symbols[0].startLine, 2);
      assert.equal(result.symbols[1].startLine, 3);
    });
  });

  describe("determinism", () => {
    it("produces identical output across runs", () => {
      const code = `import java.util.Map;\nimport java.util.List;\npublic class Z {}\npublic class A {}`;
      const r1 = adapter.extract(code, "Test.java");
      const r2 = adapter.extract(code, "Test.java");

      assert.deepEqual(r1, r2);
    });

    it("sorts symbols by line then id", () => {
      const code = `public class Z {}\npublic class A {}`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.symbols[0].name, "Z"); // line 1
      assert.equal(result.symbols[1].name, "A"); // line 2
    });

    it("sorts imports by line then id", () => {
      const code = `import java.util.Z;\nimport java.util.A;`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports[0].specifier, "java.util.Z");
      assert.equal(result.imports[1].specifier, "java.util.A");
    });
  });

  describe("edge cases", () => {
    it("handles empty class", () => {
      const code = `public class Empty {}`;
      const result = adapter.extract(code, "Empty.java");
      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.name, "Empty");
    });

    it("handles class with only fields", () => {
      const code = `public class Data {\n    private int x;\n    private String y;\n}`;
      const result = adapter.extract(code, "Data.java");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      const fields = result.symbols.filter(s => s.kind === SYMBOL_KINDS.VARIABLE);
      assert.ok(classSym);
      assert.equal(fields.length, 2);
    });

    it("handles class with only methods", () => {
      const code = `public class Service {\n    public void a() {}\n    public void b() {}\n}`;
      const result = adapter.extract(code, "Service.java");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.ok(classSym);
      assert.equal(methods.length, 2);
    });

    it("handles interface with default methods", () => {
      const code = `public interface MyInterface {\n    default void method() {}\n    static void staticMethod() {}\n}`;
      const result = adapter.extract(code, "MyInterface.java");

      const interfaceSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.INTERFACE);
      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.ok(interfaceSym);
      assert.equal(methods.length, 2);
    });

    it("handles unicode in identifiers", () => {
      const code = `public class 测试 {\n    public void 方法() {}\n}`;
      const result = adapter.extract(code, "Test.java");
      // Should not crash
      assert.ok(Array.isArray(result.symbols));
    });

    it("handles unicode in strings and comments", () => {
      const code = `// 注释\nString s = "文本";\nimport java.util.List;`;
      const result = adapter.extract(code, "Test.java");
      assert.equal(result.imports.length, 1);
    });

    it("handles very long lines", () => {
      const longImport = `import ${"a".repeat(10000)};`;
      const result = adapter.extract(longImport, "Test.java");
      assert.equal(result.imports.length, 1);
    });

    it("handles throws clause in method", () => {
      const code = `public class Service {\n    public void risky() throws IOException {}\n}`;
      const result = adapter.extract(code, "Service.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "risky");
    });

    it("handles method with annotations on parameters", () => {
      const code = `public class Controller {\n    public void handle(@RequestParam String name) {}\n}`;
      const result = adapter.extract(code, "Controller.java");

      const methods = result.symbols.filter(s => s.kind === SYMBOL_KINDS.METHOD);
      assert.equal(methods.length, 1);
      assert.equal(methods[0].name, "handle");
    });

    it("handles generic class with bounds", () => {
      const code = `public class Box<T extends Comparable<T>> {}`;
      const result = adapter.extract(code, "Box.java");

      const classSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.CLASS);
      assert.ok(classSym);
      assert.equal(classSym.name, "Box");
    });

    it("handles annotation with meta-annotations", () => {
      const code = `@Target(ElementType.TYPE)\n@Retention(RetentionPolicy.RUNTIME)\npublic @interface MyAnnotation {}`;
      const result = adapter.extract(code, "MyAnnotation.java");

      const annSym = result.symbols.find(s => s.kind === SYMBOL_KINDS.INTERFACE);
      assert.ok(annSym);
      assert.equal(annSym.name, "MyAnnotation");
    });

    it("handles module-info.java (not extracted as regular class)", () => {
      const code = `module com.example {\n    requires java.sql;\n    exports com.example.api;\n}`;
      const result = adapter.extract(code, "module-info.java");
      // Module declarations are not extracted as symbols currently
      assert.ok(Array.isArray(result.symbols));
    });
  });
});