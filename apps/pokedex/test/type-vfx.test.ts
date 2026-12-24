/** Unit tests for thematic elemental type-click VFX bursts (`src/type-vfx.ts`). */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { burstOnTypeClick } from '../src/type-vfx.js';

function stubReducedMotion(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
}

function fireClick(target: Element): void {
  document.addEventListener('click', burstOnTypeClick, { once: true });
  target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('burstOnTypeClick', () => {
  it('spawns 10 themed particles anchored to a clicked type button and removes them when animations finish', async () => {
    stubReducedMotion(false);
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const originalGetAnimations = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'getAnimations',
    );
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value: () => [{ finished }],
    });
    try {
      const button = document.createElement('button');
      button.dataset['type'] = 'electric';
      button.getBoundingClientRect = () => new DOMRect(100, 200, 80, 40);
      const label = document.createElement('span');
      button.append(label);
      document.body.append(button);

      fireClick(label);

      const burst = document.body.querySelector<HTMLElement>('.type-burst');
      expect(burst).not.toBeNull();
      expect(burst?.dataset['type']).toBe('electric');
      expect(burst?.style.left).toBe('140px');
      expect(burst?.style.top).toBe('220px');
      expect(burst?.querySelectorAll('i')).toHaveLength(10);

      finish();
      await vi.waitFor(() => {
        expect(document.body.querySelector('.type-burst')).toBeNull();
      });
    } finally {
      if (originalGetAnimations) {
        Object.defineProperty(Element.prototype, 'getAnimations', originalGetAnimations);
      } else {
        Reflect.deleteProperty(Element.prototype, 'getAnimations');
      }
    }
  });

  it('does nothing when prefers-reduced-motion is enabled or target is not a type button', () => {
    stubReducedMotion(true);
    const button = document.createElement('button');
    button.dataset['type'] = 'fire';
    document.body.append(button);

    fireClick(button);
    expect(document.body.querySelector('.type-burst')).toBeNull();

    stubReducedMotion(false);
    const plain = document.createElement('button');
    document.body.append(plain);
    fireClick(plain);
    expect(document.body.querySelector('.type-burst')).toBeNull();
  });
});
