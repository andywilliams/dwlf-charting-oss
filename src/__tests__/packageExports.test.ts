import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';

// A consumer writes `import '@dwlf/charting/styles'`. Vite's templates turn on `noUncheckedSideEffectImports`, so
// TypeScript must resolve that import to a declaration file or `npm run build` fails (TS2882). Resolve it the way a
// consumer's TypeScript does (self-reference through package.json `exports`), and ship what it resolves to.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

describe('package exports', () => {
  it.each([
    ['bundler', ts.ModuleResolutionKind.Bundler],
    ['node16', ts.ModuleResolutionKind.Node16],
  ])('the styles subpath resolves to declarations under moduleResolution %s', (_name, moduleResolution) => {
    const options: ts.CompilerOptions = {
      moduleResolution,
      module: moduleResolution === ts.ModuleResolutionKind.Bundler ? ts.ModuleKind.ESNext : ts.ModuleKind.Node16,
    };
    const containing = resolve(root, 'consumer.ts');
    const { resolvedModule } = ts.resolveModuleName('@dwlf/charting/styles', containing, options, ts.sys);
    expect(resolvedModule?.resolvedFileName).toBe(resolve(root, 'styles.d.ts'));
  });

  it('ships the styles declarations and the stylesheet behind the same subpath', () => {
    const styles = pkg.exports['./styles'];
    expect(styles.default).toBe('./dist/charting.css');
    expect(pkg.files).toContain(styles.types.replace(/^\.\//, ''));
    expect(existsSync(resolve(root, styles.types))).toBe(true);
  });

  it('keeps the stylesheet as a side effect, so webpack does not drop `import "@dwlf/charting/styles"`', () => {
    // `sideEffects: false` lets a bundler drop any file whose exports go unused, and a side-effect import uses none.
    expect(Array.isArray(pkg.sideEffects)).toBe(true);
    expect(pkg.sideEffects).toContain('*.css');
  });

  it('ships llms.txt, which leads back to the Block build guide', () => {
    expect(pkg.files).toContain('llms.txt');
    const llms = readFileSync(resolve(root, 'llms.txt'), 'utf8');
    expect(llms.startsWith('# @dwlf/charting\n')).toBe(true);
    expect(llms).toContain('https://block.dwlf.co.uk/docs/build/');
  });

  it('names only style fields that exist, so llms.txt cannot drift from the types unnoticed', () => {
    const llms = readFileSync(resolve(root, 'llms.txt'), 'utf8');
    const types = readFileSync(resolve(root, 'src/charting/types.ts'), 'utf8');
    const block = /export interface SeriesStyle \{([\s\S]*?)\n\}/.exec(types)?.[1] ?? '';
    const fields = new Set([...block.matchAll(/^ {2}(\w+)\?:/gm)].map((m) => m[1]));
    const styleLine = llms.split('\n').find((l) => l.startsWith('- `style`:')) ?? '';
    const named = [
      ...[...llms.matchAll(/style\.(\w+)/g)].map((m) => m[1]),
      ...[...styleLine.matchAll(/`(\w+)`/g)].map((m) => m[1]).filter((w) => w !== 'style'),
    ];
    expect(named.length).toBeGreaterThan(5);
    expect(named.filter((name) => !fields.has(name))).toEqual([]);
  });
});
