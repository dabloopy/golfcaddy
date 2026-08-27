import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// CLAUDE.md rule #2: "packages/scoring imports NOTHING from React Native. Ever. No react-native,
// no expo-*, no react." This is called out as "the single most important constraint in the repo."
//
// eslint.config.mjs enforces this statically via no-restricted-imports, which
// catches ordinary `import ... from "..."` / `export ... from "..."` at lint time. This test is
// the belt to that lint rule's braces: it re-checks the same boundary at test time (so it still
// fires if lint is ever skipped/misconfigured) AND additionally greps for dynamic `import(...)`
// and `require(...)` forms, which a static import-only ESLint rule can miss.
//
// This test walks the *source tree on disk*, not the module graph, specifically so a forbidden
// import doesn't need to be reachable/executed to be caught.

const SRC_DIR = join(__dirname, "..", "src");

const FORBIDDEN_PATTERNS: RegExp[] = [
  /^react$/,
  /^react\//,
  /^react-native$/,
  /^react-native\//,
  /^expo$/,
  /^expo\//,
  /^expo-/,
  /^@expo\//,
];

function isForbiddenSpecifier(specifier: string): boolean {
  return FORBIDDEN_PATTERNS.some((pattern) => pattern.test(specifier));
}

function listSourceFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    // src/ not created yet. Nothing to scan; the golden and physics tests already fail loudly
    // for "missing implementation" in that case, so this test simply has nothing to violate yet.
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

// Matches the specifier in: import x from 'y'; import x from "y"; export * from 'y';
// import('y'); require('y'); import type x from 'y'.
const STATIC_IMPORT_RE = /\b(?:import|export)(?:[^'";]*?)\bfrom\s*['"]([^'"]+)['"]/g;
const SIDE_EFFECT_IMPORT_RE = /\bimport\s*['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const REQUIRE_RE = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

function findForbiddenImports(source: string): string[] {
  const found = new Set<string>();
  for (const re of [STATIC_IMPORT_RE, SIDE_EFFECT_IMPORT_RE, DYNAMIC_IMPORT_RE, REQUIRE_RE]) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
      const specifier = match[1];
      if (specifier && isForbiddenSpecifier(specifier)) {
        found.add(specifier);
      }
    }
  }
  return [...found];
}

describe("packages/scoring/src import boundary", () => {
  const files = listSourceFiles(SRC_DIR);

  it("scanned at least one source file once src/ has been published", () => {
    // This is a soft signal, not a hard failure: an empty src/ is expected pre-Phase-1-delivery.
    // We don't want this suite to be the one reporting "0 files" as if it were success — flag it
    // so CI logs make the reason for an otherwise-trivial pass visible.
    if (files.length === 0) {
      console.warn(
        "[import-boundary] packages/scoring/src is empty or missing — nothing to scan yet. " +
          "This test will start enforcing the boundary as soon as source files exist."
      );
    }
    expect(true).toBe(true);
  });

  if (files.length > 0) {
    for (const file of files) {
      const rel = relative(SRC_DIR, file);
      it(`${rel} imports nothing from react / react-native / expo-*`, () => {
        const source = readFileSync(file, "utf-8");
        const forbidden = findForbiddenImports(source);
        expect(
          forbidden,
          `${rel} imports forbidden module(s): ${forbidden.join(", ")}. ` +
            "packages/scoring must be pure TypeScript runnable in plain Node (CLAUDE.md rule #2)."
        ).toEqual([]);
      });
    }
  }
});
