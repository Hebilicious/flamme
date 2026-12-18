import { describe, expect, it } from 'vitest';

import { cliVersion, manifestVersion } from '../src/version.js';

describe('cliVersion', () => {
  it('reads a semver out of the package manifest', () => {
    expect(cliVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('manifestVersion', () => {
  it('returns the version field of a manifest', () => {
    expect(manifestVersion({ name: '@flamme-graphql/cli', version: '1.2.3' })).toBe('1.2.3');
  });

  it('rejects a manifest without a usable version', () => {
    expect(() => manifestVersion({})).toThrow('no "version" field');
    expect(() => manifestVersion({ version: '' })).toThrow('no "version" field');
    expect(() => manifestVersion({ version: 42 })).toThrow('no "version" field');
    expect(() => manifestVersion('not a manifest')).toThrow('no "version" field');
    expect(() => manifestVersion(null)).toThrow('no "version" field');
  });
});
