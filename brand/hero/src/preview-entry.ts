import { mountPlate } from './living-plate.ts';

const root = document.querySelector<HTMLElement>('[data-plate]');
if (root !== null) {
  const controller = new AbortController();
  window.addEventListener('pagehide', () => controller.abort(), { once: true });
  mountPlate(root, controller.signal, {
    cleanAvif: './assets/clean.avif',
    cleanWebp: './assets/clean.webp',
    data: './assets/data.webp',
  });
}
