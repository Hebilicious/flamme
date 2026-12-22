/** The ordered disk snapshot shared by single-schema and multi-client generation. */
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getSystemErrorMap } from 'node:util';

import { EmitError, errorMessage } from './diagnostics.js';
import { compareNames } from './naming.js';
import { loadNativeModule, resolveNativeModule, type NativeModule } from './native.js';
import { outputs, type EmitBag, type GeneratedTree } from './plugins/host.js';

interface Entry {
  path: string;
  name: string;
  parent: string;
  source?: number;
  index?: number;
  text?: string;
}

interface Failure {
  index: number;
  temporary: string;
  syscall: string;
  errno?: number;
  message?: string;
}

interface Outcome {
  written: number[];
  failure?: Failure;
}

type HostOperation = (op: string, index: number, path: string, value: string) => string | undefined;

interface Writer {
  hostFilesystem?: boolean;
  land?(
    entries: Entry[],
    trees: GeneratedTree[],
    pid: number,
    host?: HostOperation,
  ): Promise<Outcome> | Outcome;
}

/** Windows path conversion, WASI file access and Node's permission model belong to Node. */
function hostFilesystem(entries: Entry[]): HostOperation {
  return (operation, index, path, value) => {
    const entry = entries[index];
    if (entry === undefined) throw new Error('invalid output index');
    try {
      switch (operation) {
        case 'compare':
          return readFileSync(entry.path, 'utf8') === (entry.text ?? value) ? undefined : 'changed';
        case 'open':
          writeFileSync(path, entry.text ?? value, 'utf8');
          break;
        case 'rename':
          renameSync(path, entry.path);
          break;
        case 'remove':
          rmSync(path, { force: true });
          break;
        default:
          throw new Error(`unknown file operation ${operation}`);
      }
      return undefined;
    } catch (error) {
      return errorMessage(error);
    }
  };
}

function describeFailure(failure: Failure, path: string): string {
  if (failure.message !== undefined) return failure.message;
  const errno = -(failure.errno ?? 0);
  const [code, message] = getSystemErrorMap().get(errno) ?? ['UNKNOWN', `unknown error ${errno}`];
  const { syscall, temporary } = failure;
  const detail = `${code}: ${message}, ${syscall}`;
  if (syscall === 'rename') return `${detail} '${temporary}' -> '${path}'`;
  return syscall === 'open' ? `${detail} '${temporary}'` : detail;
}

function writerBinding(): Writer {
  const binding: (NativeModule & Writer) | undefined = loadNativeModule();
  if (binding?.land !== undefined) return binding;
  const installed: (NativeModule & Writer) | undefined = resolveNativeModule({ env: {} }).module;
  if (installed?.land === undefined)
    throw new EmitError('the native compiler does not export land()');
  return installed;
}

/** Record every successful replacement for rollback, even after the first error. */
export async function writeOutputs(
  runtimeDir: string,
  bag: EmitBag,
  written: string[],
): Promise<void> {
  const writer = writerBinding();
  const trees = new Map<GeneratedTree, number>();
  const parents = new Set<string>();
  const entries = outputs(bag)
    .toSorted(([a], [b]) => compareNames(a, b))
    .map(([name, content]): Entry => {
      const path = join(runtimeDir, name);
      const parent = dirname(path);
      parents.add(parent);
      if (typeof content === 'string') return { name, path, parent, text: content };
      const source = trees.get(content.tree) ?? trees.size;
      trees.set(content.tree, source);
      return { name, path, parent, source, index: content.index };
    });
  const errors = new Map<string, string>();
  await Promise.all(
    Array.from(parents, async (parent) => {
      try {
        await mkdir(parent, { recursive: true });
      } catch (error) {
        errors.set(parent, errorMessage(error));
      }
    }),
  );
  const blocked = entries.find((entry) => errors.has(entry.parent));
  const ready = entries.filter((entry) => !errors.has(entry.parent));
  const host =
    process.platform === 'win32' ||
    process.permission !== undefined ||
    writer.hostFilesystem === true ||
    ready.some(
      ({ path, text }) =>
        path.includes('\0') || (text !== undefined && /[\uD800-\uDFFF]/u.test(text)),
    );
  const outcome = await writer.land?.(
    ready,
    [...trees.keys()],
    process.pid,
    host ? hostFilesystem(ready) : undefined,
  );
  if (outcome === undefined) throw new EmitError('missing native write result');
  for (const index of outcome.written) {
    const entry = ready[index];
    if (entry !== undefined) written.push(entry.name);
  }
  const failure = outcome.failure;
  const failed = failure === undefined ? undefined : ready[failure.index];
  if (blocked !== undefined && (failed === undefined || blocked.name < failed.name)) {
    throw new EmitError(errors.get(blocked.parent) ?? 'cannot create directory');
  }
  if (failed !== undefined && failure !== undefined) {
    throw new EmitError(`cannot write ${failed.name}: ${describeFailure(failure, failed.path)}`);
  }
}
