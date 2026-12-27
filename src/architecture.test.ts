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
  const matches = text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)(['"])([^'"]+)\1/g);
  return [...matches].flatMap((match) => (match[2] === undefined ? [] : [match[2]]));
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

/** The surface that owns a state or entry module, or null for a neutral module (TR-05). */
function surfaceOwner(path: string): string | null {
  const normalized = path.replace(/\.(ts|svelte)$/, '');
  if (normalized === 'ui/popup-state' || normalized === 'entrypoints/popup/App') {
    return 'popup';
  }
  if (normalized === 'ui/options-state' || normalized === 'entrypoints/options/App') {
    return 'options';
  }
  if (normalized === 'content/in-page') {
    return 'content';
  }
  return null;
}

/** The surface of a source file that must not import another surface's module, or null (TR-05). */
function surfaceOf(path: string): string | null {
  if (path.startsWith('entrypoints/options/') || path === 'ui/options-state.ts') {
    return 'options';
  }
  if (path.startsWith('entrypoints/popup/') || path === 'ui/popup-state.ts') {
    return 'popup';
  }
  if (path.startsWith('content/') || path === 'entrypoints/content.ts') {
    return 'content';
  }
  if (path.startsWith('ui/')) {
    return 'ui';
  }
  return null;
}

/** The cross-surface imports of the given source entries (TR-05). */
function crossSurfaceViolations(entries: Array<{ path: string; text: string }>): string[] {
  const violations: string[] = [];
  for (const { path, text } of entries) {
    const surface = surfaceOf(path);
    if (surface === null) {
      continue;
    }
    for (const specifier of importsOf(text)) {
      const target = importedPath(join(sourceRoot, path), specifier);
      if (target === null) {
        continue;
      }
      const owner = surfaceOwner(target);
      if (owner !== null && owner !== surface) {
        violations.push(`${path} imports ${specifier}`);
      }
    }
  }
  return violations;
}

// TR-05: the content and background entrypoints import no Svelte.
test('TestEntrypoints_ContentAndBackground_Read_NoSvelte', () => {
  const files = ['entrypoints/content.ts', 'entrypoints/background.ts'];
  const offenders = files.filter((path) => {
    const imports = importsOf(readFileSync(join(sourceRoot, path), 'utf8'));
    return imports.some((specifier) => specifier === 'svelte' || specifier.endsWith('.svelte'));
  });
  expect(offenders).toEqual([]);
});

// TR-05: options, popup, content and neutral ui modules import no other surface's state or entry module.
test('TestSourceImports_CrossSurfaceModules_Read_NoCrossSurfaceImport', () => {
  const entries = [...sourceFiles(sourceRoot)].map((file) => ({
    path: projectPath(file),
    text: readFileSync(file, 'utf8'),
  }));
  expect(crossSurfaceViolations(entries)).toEqual([]);
});

const crossSurfaceCases: Array<[string, string, string]> = [
  ['OptionsImportsPopupState', 'entrypoints/options/App.svelte', '@/ui/popup-state'],
  ['PopupImportsOptionsState', 'entrypoints/popup/App.svelte', '@/ui/options-state'],
  ['ContentImportsPopupState', 'content/in-page.ts', '@/ui/popup-state'],
  ['ContentImportsOptionsState', 'content/in-page.ts', '@/ui/options-state'],
  ['PopupImportsOptionsEntry', 'entrypoints/popup/App.svelte', '@/entrypoints/options/App.svelte'],
  ['UiImportsOptionsState', 'ui/CatalogSection.svelte', '@/ui/options-state'],
  ['UiImportsPopupState', 'ui/StorageSection.svelte', '@/ui/popup-state'],
];

// TR-05: the cross-surface guard reports an import of another surface's module.
test.each(crossSurfaceCases)(
  'TestCrossSurfaceViolations_%s_Read_Violation',
  (_case, path, specifier) => {
    const text = `import value from '${specifier}';`;
    expect(crossSurfaceViolations([{ path, text }])).toEqual([`${path} imports ${specifier}`]);
  },
);

const importSyntaxCases: Array<[string, string]> = [
  ['DoubleQuotedStatic', 'import value from "@/ui/popup-state";'],
  ['TypeImportDoubleQuoted', 'import type { X } from "@/ui/popup-state";'],
  ['DynamicDoubleQuoted', 'const value = await import("@/ui/popup-state");'],
  ['DynamicSingleQuoted', "const value = await import('@/ui/popup-state');"],
];

// TR-05: the cross-surface guard reports double-quoted, type and dynamic imports.
test.each(importSyntaxCases)('TestCrossSurfaceViolations_%s_Read_Violation', (_case, text) => {
  expect(crossSurfaceViolations([{ path: 'entrypoints/options/App.svelte', text }])).toEqual([
    'entrypoints/options/App.svelte imports @/ui/popup-state',
  ]);
});

const domainConceptModules = [
  'catalog',
  'translation',
  'settings',
  'provider',
  'site',
  'storage',
].map((name) => `domain/${name}.ts`);

// TR-05, TR-53: domain concept modules never import the failure module.
test('TestDomainConceptImports_FailureModule_Read_NoViolation', () => {
  const violations: string[] = [];
  for (const path of domainConceptModules) {
    const file = join(sourceRoot, path);
    for (const specifier of importsOf(readFileSync(file, 'utf8'))) {
      if (importedPath(file, specifier) === 'domain/failure') {
        violations.push(`${path} imports ${specifier}`);
      }
    }
  }
  expect(violations).toEqual([]);
});

// TR-05, TR-53: domain concept modules define no error classes or error-code vocabularies.
test('TestDomainConceptDefinitions_ErrorTypes_Read_NoDefinitions', () => {
  const violations: string[] = [];
  for (const path of domainConceptModules) {
    const text = readFileSync(join(sourceRoot, path), 'utf8');
    if (/\bclass\s+\w*Error\b/.test(text) || /\bexport const [A-Z0-9_]*ERROR_CODES\b/.test(text)) {
      violations.push(path);
    }
  }
  expect(violations).toEqual([]);
});

/** The domain concept modules one concept file imports. */
function importedConceptModules(path: string): string[] {
  const file = join(sourceRoot, path);
  return importsOf(readFileSync(file, 'utf8')).flatMap((specifier) => {
    const target = importedPath(file, specifier);
    if (target === null) {
      return [];
    }
    const concept = `${target}.ts`;
    return domainConceptModules.includes(concept) ? [concept] : [];
  });
}

// TDD-001 §2: the domain concept import graph is acyclic; site and provider are leaves.
test('TestDomainImportGraph_ConceptModules_Read_Acyclic', () => {
  const graph = new Map(domainConceptModules.map((path) => [path, importedConceptModules(path)]));
  expect(graph.get('domain/site.ts')).toEqual([]);
  expect(graph.get('domain/provider.ts')).toEqual([]);
  expect(new Set(graph.get('domain/translation.ts') ?? [])).toEqual(
    new Set(['domain/site.ts', 'domain/provider.ts']),
  );
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (path: string): boolean => {
    if (visiting.has(path)) {
      return true;
    }
    if (visited.has(path)) {
      return false;
    }
    visiting.add(path);
    for (const next of graph.get(path) ?? []) {
      if (hasCycle(next)) {
        return true;
      }
    }
    visiting.delete(path);
    visited.add(path);
    return false;
  };
  const cycles = domainConceptModules.filter((path) => hasCycle(path));
  expect(cycles).toEqual([]);
});
