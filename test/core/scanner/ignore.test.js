import assert from "node:assert/strict";
import test from "node:test";
import {
  IGNORE_DIAGNOSTIC_CODES,
  IgnoreMatcher,
  MAX_IGNORE_PATTERN_LENGTH,
  createIgnoreMatcher,
  parseIgnoreSource,
} from "../../../src/core/scanner/ignore.js";

function compile(content, baseDir = "") {
  const parsed = parseIgnoreSource({
    source: ".gitignore",
    baseDir,
    content,
  });
  return { matcher: new IgnoreMatcher(parsed.rules), diagnostics: parsed.diagnostics };
}

test("blank lines, comments, and CRLF are ignored", () => {
  const { matcher, diagnostics } = compile(
    "# comment\r\n\r\n   \r\n*.log\r\n",
  );

  assert.deepEqual(diagnostics, []);
  assert.equal(matcher.isIgnored("a.log", false), true);
  assert.equal(matcher.isIgnored("a.js", false), false);
});

test("a pattern without a slash matches at any depth", () => {
  const { matcher } = compile("*.log\n");

  assert.equal(matcher.isIgnored("a.log", false), true);
  assert.equal(matcher.isIgnored("src/a.log", false), true);
  assert.equal(matcher.isIgnored("src/deep/a.log", false), true);
  assert.equal(matcher.isIgnored("src/a.js", false), false);
});

test("a leading slash anchors a pattern to its source directory", () => {
  const { matcher } = compile("/foo\n");

  assert.equal(matcher.isIgnored("foo", false), true);
  assert.equal(matcher.isIgnored("foo", true), true);
  assert.equal(matcher.isIgnored("sub/foo", false), false);
  assert.equal(matcher.isIgnored("sub/foo", true), false);
});

test("an interior slash anchors a pattern to its source directory", () => {
  const { matcher } = compile("doc/frotz\n");

  assert.equal(matcher.isIgnored("doc/frotz", false), true);
  assert.equal(matcher.isIgnored("doc/sub/frotz", false), false);
  assert.equal(matcher.isIgnored("frotz", false), false);
});

test("a trailing slash restricts a pattern to directories", () => {
  const { matcher } = compile("build/\n");

  assert.equal(matcher.isIgnored("build", true), true);
  assert.equal(matcher.isIgnored("src/build", true), true);
  assert.equal(matcher.isIgnored("build", false), false);
});

test("wildcards and character classes are supported", () => {
  const { matcher } = compile("?.js\n[abc].ts\n[!abc].go\n");

  assert.equal(matcher.isIgnored("a.js", false), true);
  assert.equal(matcher.isIgnored("ab.js", false), false);
  assert.equal(matcher.isIgnored("a/b.js", false), true);
  assert.equal(matcher.isIgnored("a/bb.js", false), false);
  assert.equal(matcher.isIgnored("a.ts", false), true);
  assert.equal(matcher.isIgnored("d.ts", false), false);
  assert.equal(matcher.isIgnored("d.go", false), true);
  assert.equal(matcher.isIgnored("a.go", false), false);
});

test("double-star patterns match zero or more directories", () => {
  const anyFoo = compile("**/foo\n").matcher;
  assert.equal(anyFoo.isIgnored("foo", false), true);
  assert.equal(anyFoo.isIgnored("foo", true), true);
  assert.equal(anyFoo.isIgnored("x/foo", false), true);
  assert.equal(anyFoo.isIgnored("x/y/foo", false), true);

  const contentsOfFoo = compile("foo/**\n").matcher;
  assert.equal(contentsOfFoo.isIgnored("foo", true), false);
  assert.equal(contentsOfFoo.isIgnored("foo/bar", false), true);
  assert.equal(contentsOfFoo.isIgnored("foo/bar/baz", false), true);

  const zeroOrMore = compile("a/**/b\n").matcher;
  assert.equal(zeroOrMore.isIgnored("a/b", false), true);
  assert.equal(zeroOrMore.isIgnored("a/x/b", false), true);
  assert.equal(zeroOrMore.isIgnored("a/x/y/b", false), true);
});

test("consecutive asterisks that are not slash-bounded do not cross directories", () => {
  const { matcher } = compile("a**b\n");

  assert.equal(matcher.isIgnored("ab", false), true);
  assert.equal(matcher.isIgnored("axxb", false), true);
  assert.equal(matcher.isIgnored("a/b", false), false);
});

test("the last matching rule wins", () => {
  const { matcher } = compile("*.log\n!keep.log\n");

  assert.equal(matcher.isIgnored("drop.log", false), true);
  assert.equal(matcher.isIgnored("keep.log", false), false);
});

test("escaped leading hash and bang are literals", () => {
  const { matcher } = compile("\\#file\n\\!file\n");

  assert.equal(matcher.isIgnored("#file", false), true);
  assert.equal(matcher.isIgnored("!file", false), true);
  assert.equal(matcher.isIgnored("file", false), false);
});

test("unescaped trailing spaces are removed but escaped spaces are kept", () => {
  const { matcher } = compile("foo   \nbar\\ \n");

  assert.equal(matcher.isIgnored("foo", false), true);
  assert.equal(matcher.isIgnored("bar ", false), true);
});

test("a nested ignore file is scoped to its directory", () => {
  const { matcher } = compile("*.log\n", "sub");

  assert.equal(matcher.isIgnored("sub/a.log", false), true);
  assert.equal(matcher.isIgnored("sub/deep/a.log", false), true);
  assert.equal(matcher.isIgnored("a.log", false), false);
});

test("later sources override earlier sources", () => {
  const { matcher } = createIgnoreMatcher([
    { source: "root", baseDir: "", content: "*.log\n" },
    { source: "nested", baseDir: "", content: "!keep.log\n" },
  ]);

  assert.equal(matcher.isIgnored("drop.log", false), true);
  assert.equal(matcher.isIgnored("keep.log", false), false);
});

test("an unterminated character class is reported and treated literally", () => {
  const { matcher, diagnostics } = compile("[abc\n");

  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, IGNORE_DIAGNOSTIC_CODES.INVALID_PATTERN);
  assert.equal(diagnostics[0].line, 1);
  assert.equal(matcher.isIgnored("[abc", false), true);
  assert.equal(matcher.isIgnored("a", false), false);
});

test("an overlong pattern is reported and skipped", () => {
  const pattern = "a".repeat(MAX_IGNORE_PATTERN_LENGTH + 1);
  const { matcher, diagnostics } = compile(`${pattern}\n`);

  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, IGNORE_DIAGNOSTIC_CODES.PATTERN_TOO_LONG);
  assert.equal(matcher.isIgnored(pattern, false), false);
});

test("matching is deterministic and does not mutate the source", () => {
  const content = "# comment\n*.log\n!keep.log\n";
  const first = compile(content);
  const second = compile(content);

  assert.equal(first.matcher.isIgnored("a.log", false), true);
  assert.equal(second.matcher.isIgnored("a.log", false), true);
  assert.deepEqual(first.diagnostics, second.diagnostics);
  assert.equal(content, "# comment\n*.log\n!keep.log\n");
});

test("invalid matcher input is rejected", () => {
  assert.throws(() => new IgnoreMatcher(null), TypeError);
  assert.throws(
    () => parseIgnoreSource({ source: "", content: "" }),
    TypeError,
  );
  assert.throws(
    () => parseIgnoreSource({ source: ".gitignore", content: null }),
    TypeError,
  );
});