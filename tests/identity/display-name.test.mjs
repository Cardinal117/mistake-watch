import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

function load(file) {
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports,
    require: (specifier) => {
      if (specifier === "server-only") return {};
      if (specifier.startsWith("."))
        return load(path.resolve(path.dirname(file), specifier + ".ts"));
      return require(specifier);
    },
  });
  return exports;
}

const { normalizeDisplayName } = load(
  path.join(root, "lib/identity/guest-token.ts"),
);

test("display-name normalization preserves the established admission contract", () => {
  for (const name of [
    "A",
    "x7!%_".repeat(16),
    "漢".repeat(80),
    "🚀".repeat(40),
    "e\u0301".repeat(40),
  ]) {
    assert.equal(normalizeDisplayName(name), name);
  }
  assert.equal(normalizeDisplayName("  Ada \t Lovelace  "), "Ada Lovelace");
  assert.equal(
    normalizeDisplayName(" " + "A".repeat(78) + "   B "),
    "A".repeat(78) + " B",
  );
});

test("direct server callers still reject empty or over-limit normalized names", () => {
  for (const name of ["", " \t ", "a".repeat(81), "🚀".repeat(41)]) {
    assert.throws(
      () => normalizeDisplayName(name),
      /Display name must be between 1 and 80 characters/,
    );
  }
});
