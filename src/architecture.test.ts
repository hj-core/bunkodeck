import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

/** The source root, from this file's URL. */
const sourceRoot = fileURLToPath(new URL('.', import.meta.url));

/**
 * The layers and the imports each may make (TR-05). An entry is a layer, or a
 * path under one for an edge the rule allows only there.
 */
const allowedImports: Record<string, string[]> = {
  domain: [],
  pipeline: ['domain'],
  schemas: ['domain'],
  adapters: ['domain'],
  providers: ['domain', 'schemas'],
  storage: ['domain', 'schemas'],
  messaging: ['domain', 'schemas'],
  export: ['domain', 'schemas', 'ui/copy'],
  ui: ['domain', 'messaging'],
  content: ['domain', 'messaging', 'pipeline', 'export', 'ui'],
  background: ['domain', 'messaging', 'providers'],
};

/** The packages each layer may import (TR-05). */
const allowedPackages: Record<string, string[]> = {
  domain: [],
  pipeline: [],
  schemas: ['zod'],
  adapters: [],
  providers: ['@ai-sdk/google', '@opencode/ai-sdk-provider', 'ai', 'zod'],
  storage: ['zod'],
  messaging: ['zod'],
  export: [],
  ui: ['svelte'],
  content: [],
  background: [],
};

/** A per-file limit tighter than its layer's: the badge imports messaging only (TR-05). */
const fileLayers: Record<string, string[]> = {
  'background/badge.ts': ['messaging'],
};

/** Every source file under a directory, the tests and fixtures excluded. */
function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* sourceFiles(path);
    } else if (
      (entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.fixture.ts')) ||
      entry.name.endsWith('.svelte')
    ) {
      yield path;
    }
  }
}

/** A source path under the source root, with `/` separators. */
function projectPath(file: string): string {
  return relative(sourceRoot, file).split(sep).join('/');
}

/** The layer of a source path, or null when it is outside the layered modules. */
function layerOf(path: string): string | null {
  const head = path.split('/')[0] ?? '';
  if (head === 'entrypoints') {
    return 'entrypoints';
  }
  return head in allowedImports ? head : null;
}

/** The module specifiers one source text imports. */
function importsOf(text: string): string[] {
  return [...text.matchAll(/(?:from|import)\s+'([^']+)'/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

/** The project path an import names, or null for a package or an asset outside the source. */
function importedPath(file: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) {
    return specifier.slice(2);
  }
  if (specifier.startsWith('.')) {
    return projectPath(join(dirname(file), specifier));
  }
  return null;
}

/** Whether a list of allowed entries covers a target path or package. */
function isAllowed(allowed: string[], target: string): boolean {
  return allowed.some((entry) => target === entry || target.startsWith(`${entry}/`));
}

// TR-05: each layer imports only what the dependency rule allows.
test('TestSourceImports_Layers_Read_FollowDependencyRule', () => {
  const violations: string[] = [];
  for (const file of sourceFiles(sourceRoot)) {
    const path = projectPath(file);
    const layer = layerOf(path);
    if (layer === null || layer === 'entrypoints') {
      continue;
    }
    const layers = fileLayers[path] ?? allowedImports[layer] ?? [];
    const packages = allowedPackages[layer] ?? [];
    for (const specifier of importsOf(readFileSync(file, 'utf8'))) {
      if (layer === 'content' && specifier.endsWith('.svelte')) {
        violations.push(`${path} imports ${specifier}`);
        continue;
      }
      const target = importedPath(file, specifier);
      if (target === null) {
        if (!isAllowed(packages, specifier)) {
          violations.push(`${path} imports ${specifier}`);
        }
        continue;
      }
      const targetLayer = layerOf(target);
      if (targetLayer === null || targetLayer === layer) {
        continue;
      }
      if (!isAllowed(layers, target)) {
        violations.push(`${path} imports ${specifier}`);
      }
    }
  }
  expect(violations).toEqual([]);
});

// TR-05: the content and background entrypoints import no Svelte.
test('TestEntrypoints_ContentAndBackground_Read_NoSvelte', () => {
  const files = ['entrypoints/content.ts', 'entrypoints/background.ts'];
  const offenders = files.filter((path) => {
    const imports = importsOf(readFileSync(join(sourceRoot, path), 'utf8'));
    return imports.some((specifier) => specifier === 'svelte' || specifier.endsWith('.svelte'));
  });
  expect(offenders).toEqual([]);
});
