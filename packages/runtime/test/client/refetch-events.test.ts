/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';

import { createClient } from '../../src/index.js';
import { createMockTransport, requestsFor } from '../helpers/mockTransport.js';
import { CONFIG, infoArtifact, speciesPayload } from '../cache/fixture.js';

describe('Client refetchOnFocus and refetchOnReconnect', () => {
  it('refetches active subscribed query stores on focus and online, and removes listeners on dispose', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    try {
      const mock = createMockTransport();
      mock.respond('Info', () => ({ data: { species: speciesPayload({ id: 1 }) } }));

      const client = createClient({
        fetch: mock.fetch,
        ...CONFIG,
        refetchOnFocus: true,
        refetchOnReconnect: true,
      });

      const store = client.observe({ artifact: infoArtifact(), variables: { id: 1 } });
      const stop = store.subscribe(() => {});
      await store.send({ variables: { id: 1 } });
      expect(requestsFor(mock, 'Info')).toHaveLength(1);

      window.dispatchEvent(new Event('focus'));
      await vi.waitFor(() => {
        expect(requestsFor(mock, 'Info')).toHaveLength(2);
      });

      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => {
        expect(requestsFor(mock, 'Info')).toHaveLength(3);
      });

      client.dispose();
      const addedFocus = addSpy.mock.calls.filter(([type]) => type === 'focus').length;
      const removedFocus = removeSpy.mock.calls.filter(([type]) => type === 'focus').length;
      const addedOnline = addSpy.mock.calls.filter(([type]) => type === 'online').length;
      const removedOnline = removeSpy.mock.calls.filter(([type]) => type === 'online').length;
      expect(addedFocus).toBeGreaterThan(0);
      expect(removedFocus).toBe(addedFocus);
      expect(addedOnline).toBeGreaterThan(0);
      expect(removedOnline).toBe(addedOnline);

      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
      expect(requestsFor(mock, 'Info')).toHaveLength(3);

      stop();
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it('attaches per-store focus listener only while the store is active and detaches on cleanup', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    try {
      const mock = createMockTransport();
      mock.respond('Info', () => ({ data: { species: speciesPayload({ id: 1 }) } }));

      const client = createClient({ fetch: mock.fetch, ...CONFIG });
      expect(addSpy.mock.calls.filter(([type]) => type === 'focus')).toHaveLength(0);

      const store = client.observe({
        artifact: infoArtifact(),
        variables: { id: 1 },
        refetchOnFocus: true,
      });
      const stop = store.subscribe(() => {});
      await store.send({ variables: { id: 1 } });
      expect(requestsFor(mock, 'Info')).toHaveLength(1);

      window.dispatchEvent(new Event('focus'));
      await vi.waitFor(() => {
        expect(requestsFor(mock, 'Info')).toHaveLength(2);
      });

      stop();
      const addedCallbacks = addSpy.mock.calls
        .filter(([type]) => type === 'focus')
        .map(([, cb]) => cb);
      const removedCallbacks = removeSpy.mock.calls
        .filter(([type]) => type === 'focus')
        .map(([, cb]) => cb);
      expect(addedCallbacks).toHaveLength(1);
      expect(removedCallbacks).toEqual(addedCallbacks);

      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
      expect(requestsFor(mock, 'Info')).toHaveLength(2);

      const stopAgain = store.subscribe(() => {});
      window.dispatchEvent(new Event('focus'));
      await vi.waitFor(() => {
        expect(requestsFor(mock, 'Info')).toHaveLength(3);
      });
      stopAgain();

      client.dispose();
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});
