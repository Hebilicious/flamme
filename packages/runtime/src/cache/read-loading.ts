/**
 * `@loading` frame synthesis and loading-view merging capability (§7.1, §7.2, D3).
 *
 * Extracted from `cache/read.ts` and `reader.ts` so SPAs that never use `@loading` bundle 0 bytes
 * of frame synthesis, placeholder list generation, and `Pending` sentinel checks.
 */
import type {
  FieldSpec,
  FragmentAliasSpec,
  FragmentReference,
  FragmentSpec,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { CacheLayer } from '../cache.js';
import type { LoadingCapability, LoadingFieldReader } from '../capabilities.js';
import { isIncluded } from '../directives.js';
import { isLoadingFrame, markLoadingFrame, Pending, PendingValue } from '../loading.js';
import { fragmentKey } from '../mask.js';
import type { ReadContext } from './internal.js';
import { evaluateKey, keyFieldsForType } from './keys.js';
import { evaluateArguments } from './read.js';

type MarkerEntry = FragmentReference | undefined;

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
  }
  return value;
}

function forcedRecord(spec: FieldSpec): boolean {
  const isList = spec.modifiers.startsWith('[');
  return !isList && (spec.pagination !== undefined || spec.list !== undefined);
}

function frameTarget(
  context: ReadContext,
  spec: FieldSpec,
  recordId: RecordId | null,
  fieldKey: string,
  enclosingAddressable: boolean,
  top: CacheLayer | undefined,
): { readonly id: RecordId | null; readonly addressable: boolean } {
  if (recordId === null || spec.selection === undefined) {
    return { id: recordId, addressable: false };
  }
  const link = context.storage.getLink(recordId, fieldKey, top);
  if (typeof link === 'string') {
    return { id: link, addressable: true };
  }
  if (context.storage.has(recordId, fieldKey, top)) {
    return { id: recordId, addressable: false };
  }
  if (forcedRecord(spec)) {
    return { id: recordId, addressable: true };
  }
  const declared = context.config.keys?.[spec.type];
  const addressable =
    declared === undefined
      ? enclosingAddressable && keyFieldsForType(context.config, spec.type).length > 0
      : declared.length > 0;
  return { id: recordId, addressable };
}

function loadingMarkerOf(
  fragments: Readonly<Record<string, FragmentSpec>>,
  recordId: RecordId | null,
  variables: Variables,
  loading: boolean,
  markClientDeferred?: (reference: FragmentReference) => FragmentReference,
): Record<string, MarkerEntry> {
  const refs: Record<string, MarkerEntry> = {};
  for (const [name, spec] of Object.entries(fragments)) {
    if (loading && spec.loading !== true) {
      continue;
    }
    if (recordId === null) {
      continue;
    }
    if (isIncluded(spec, variables)) {
      const ref: FragmentReference = {
        parent: recordId,
        variables: evaluateArguments(spec.arguments, variables, spec.defaults),
      };
      refs[name] =
        spec.defer?.client === true && markClientDeferred !== undefined
          ? markClientDeferred(ref)
          : ref;
    } else {
      refs[name] = undefined;
    }
  }
  return refs;
}

function loadingAliasReference(
  spec: FragmentAliasSpec,
  recordId: RecordId,
  variables: Variables,
  markClientDeferred?: (reference: FragmentReference) => FragmentReference,
): unknown {
  if (spec.loading !== true || !isIncluded(spec, variables)) {
    return undefined;
  }
  const marker: Record<string, MarkerEntry> = {
    ...loadingMarkerOf(spec.fragments ?? {}, recordId, variables, false, markClientDeferred),
    [spec.fragment]: {
      parent: recordId,
      variables: evaluateArguments(spec.arguments, variables, spec.defaults),
    },
  };
  return freeze(markLoadingFrame({ [fragmentKey]: freeze(marker) }));
}

function buildLoadingFrame(
  context: ReadContext,
  selection: SubscriptionSelection,
  recordId: RecordId | null,
  addressable: boolean,
  variables: Variables,
  mask: boolean,
  top: CacheLayer | undefined,
  track: (record: RecordId, field: string) => void,
  readField: LoadingFieldReader,
  markPartial: () => void,
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  let found = 0;
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (mask && spec.visible !== true) {
      continue;
    }
    if (!isIncluded(spec, variables)) {
      continue;
    }
    const fieldKey = recordId === null ? spec.keyRaw : evaluateKey(spec.keyRaw, variables);
    const target = frameTarget(context, spec, recordId, fieldKey, addressable, top);

    if (spec.loading === undefined) {
      if (recordId === null) {
        continue;
      }
      track(recordId, fieldKey);
      const stored = readField(spec, recordId, fieldKey);
      if (stored.missing) {
        markPartial();
        continue;
      }
      out[name] = stored.value;
      found += 1;
      continue;
    }
    out[name] = buildPlaceholder(
      context,
      spec,
      target.id,
      target.addressable,
      variables,
      mask,
      top,
      track,
      readField,
      markPartial,
    );
    found += 1;
  }

  const markClientDeferred = context.capabilities?.defer?.markClientDeferred;
  if (mask && selection.fragments !== undefined && Object.keys(selection.fragments).length > 0) {
    const marker = loadingMarkerOf(
      selection.fragments,
      recordId,
      variables,
      true,
      markClientDeferred,
    );
    if (addressable && Object.keys(marker).length > 0) {
      out[fragmentKey] = marker;
    }
    found += 1;
  }
  if (mask) {
    for (const [alias, spec] of Object.entries(selection.fragmentAliases ?? {})) {
      out[alias] =
        addressable && recordId !== null
          ? loadingAliasReference(spec, recordId, variables, markClientDeferred)
          : undefined;
      found += 1;
    }
  }
  if (found === 0) {
    return null;
  }
  markLoadingFrame(out);
  return freeze(out);
}

function buildPlaceholder(
  context: ReadContext,
  spec: FieldSpec,
  recordId: RecordId | null,
  addressable: boolean,
  variables: Variables,
  mask: boolean,
  top: CacheLayer | undefined,
  track: (record: RecordId, field: string) => void,
  readField: LoadingFieldReader,
  markPartial: () => void,
): unknown {
  const meta = spec.loading?.list;
  const continues = spec.loading?.kind === 'continue' && spec.selection !== undefined;
  const build = (): unknown => {
    if (!continues) {
      return PendingValue;
    }
    return buildLoadingFrame(
      context,
      spec.selection ?? {},
      recordId,
      addressable,
      variables,
      mask,
      top,
      track,
      readField,
      markPartial,
    );
  };

  if (meta === undefined) {
    return build();
  }
  let nested: unknown = build;
  for (let level = 0; level < meta.depth; level += 1) {
    const inner = nested;
    nested = Array.from({ length: meta.count }, () =>
      typeof inner === 'function' ? inner() : inner,
    );
  }
  return typeof nested === 'function' ? nested() : nested;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasDirectPlaceholder(value: Record<string, unknown>): boolean {
  return Object.values(value).some(
    (entry) =>
      entry instanceof Pending ||
      (Array.isArray(entry) &&
        entry.some((item) => item instanceof Pending || isLoadingFrame(item))),
  );
}

/**
 * Fills only the fields the stored read is missing with the frame's placeholders, keeping
 * structural sharing intact for every already-loaded key.
 */
export function mergeLoadingView(stored: unknown, frame: unknown): unknown {
  if (stored === undefined) {
    return frame;
  }
  if (stored === null) {
    return null;
  }
  if (frame === undefined || frame === null) {
    return stored;
  }
  if (Array.isArray(stored) && Array.isArray(frame)) {
    let changed = false;
    const out: unknown[] = stored.slice();
    const shared = Math.min(stored.length, frame.length);
    for (let index = 0; index < shared; index += 1) {
      const merged = mergeLoadingView(out[index], frame[index]);
      if (merged !== out[index]) {
        out[index] = merged;
        changed = true;
      }
    }
    return changed ? out : stored;
  }
  if (isPlainRecord(stored) && isPlainRecord(frame)) {
    let changed = false;
    const out: Record<string, unknown> = { ...stored };
    for (const [key, value] of Object.entries(frame)) {
      if (!(key in out)) {
        out[key] = value;
        changed = true;
        continue;
      }
      const merged = mergeLoadingView(out[key], value);
      if (merged !== out[key]) {
        out[key] = merged;
        changed = true;
      }
    }
    if (!changed) {
      return stored;
    }
    return hasDirectPlaceholder(out) ? markLoadingFrame(out) : out;
  }
  return stored;
}

/** Standard `@loading` capability hook wired into `Cache` when `@loading` is enabled. */
export const loadingCapability: LoadingCapability =
  /* @__PURE__ */ Object.freeze<LoadingCapability>({
    buildFrame: ({
      context,
      selection,
      recordId,
      variables,
      mask,
      top,
      track,
      readField,
      markPartial,
    }) =>
      buildLoadingFrame(
        context,
        selection,
        recordId,
        true,
        variables,
        mask,
        top,
        track,
        readField,
        markPartial,
      ),
    mergeLoadingView,
    isLoadingFrame,
  });
