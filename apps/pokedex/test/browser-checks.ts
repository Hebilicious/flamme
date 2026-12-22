/**
 * What only a real browser can show about the built app, measured in Chromium through
 * `playwright-cli`: that the overview fits the screen, nothing shifts, the chapter bar stays put, the
 * longest Pokédex entries fit their space, both party pickers scroll, and the app opens offline.
 *
 * It serves `dist/` on a free port and runs each probe in its own browser session, all at once:
 *
 * ```sh
 * moon run pokedex:browser-check
 * ```
 */
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const VITE = join(APP_DIR, 'node_modules/vite/bin/vite.js');

/** Shared by every probe: page errors, layout shift, and the species page once it has data. */
const PRELUDE = `
  const errors = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    window.shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.shift += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const shift = () => page.evaluate(() => Number(window.shift.toFixed(3)));
  const settle = () => page.evaluate(() => Promise.all(
    document.getAnimations().filter((a) => a.effect.getComputedTiming().endTime < Infinity).map((a) => a.finished.catch(() => {})),
  ).then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))));
  const species = async (path) => {
    await page.goto(ORIGIN + path);
    await page.locator('[data-testid="flavor-text"]').waitFor();
    await settle();
  };`;

/** Each probe returns the names of what went wrong, so an empty list passes. */
const PROBES: Readonly<Record<string, string>> = {
  'the overview and its chapter bar fit a desktop screen': `
    for (const [width, height] of [[1440, 900], [1280, 720]]) {
      await page.setViewportSize({ width, height });
      await species('/6');
      const fit = await page.evaluate(() => ({
        bar: document.querySelector('.chapter-rail').getBoundingClientRect().bottom,
        screen: document.querySelector('#screen').getBoundingClientRect().bottom,
        dock: document.querySelector('.dock').getBoundingClientRect(),
      }));
      if (fit.bar > fit.screen) failed.push(width + ': the bar ends at ' + fit.bar + ' of ' + fit.screen);
      if (fit.dock.width > fit.dock.height) failed.push(width + ': the dock is horizontal');
    }`,
  'phones have no sideways scroll': `
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const path of ['/6', '/dex', '/party', '/types']) {
        await page.goto(ORIGIN + path);
        await page.locator('.strip.display > *').first().waitFor();
        await settle();
        const wide = await page.evaluate(() => document.querySelector('#screen').scrollWidth - document.querySelector('#screen').clientWidth);
        if (wide > 0) failed.push(width + ' ' + path + ': ' + wide + 'px too wide');
      }
    }`,
  'nothing shifts while loading, moving between species and changing the view': `
    await page.setViewportSize({ width: 1440, height: 900 });
    await species('/6');
    for (const id of [7, 8]) {
      await page.keyboard.press('ArrowRight');
      await page.waitForURL('**/' + id);
      await page.locator('.nameplate .display').waitFor();
      await settle();
    }
    for (const mode of ['Sprite', '3D', 'Card', 'Art']) {
      await page.getByRole('tab', { name: mode }).click();
      await settle();
    }
    const total = await shift();
    if (total >= 0.01) failed.push('shifted by ' + total);`,
  'chapters keep the same buttons, species, URL and keyboard access': `
    const read = () => page.evaluate(() => {
      const bar = document.querySelector('.chapter-rail');
      const keys = [...bar.querySelectorAll('button')];
      window.bar ??= bar;
      window.keys ??= keys;
      return JSON.stringify({
        same: window.bar === bar && keys.every((key, i) => window.keys[i] === key),
        buttons: keys.map((b) => {
          const box = b.getBoundingClientRect();
          return [box.left, box.top, box.width, box.height];
        }),
      });
    });
    const name = page.locator('.specimen-bar .identity:has-text("Charizard")');
    const becomes = (state) => name.waitFor({ state, timeout: 3000 }).then(() => true, () => false);
    const scroll = async (top) => {
      await page.evaluate((y) => {
        document.querySelector('#screen').scrollTop = y;
        document.querySelector('.scene-view').scrollTop = y;
      }, top);
      await settle();
    };
    for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [390, 844], [320, 844]]) {
      await page.setViewportSize({ width, height });
      await species('/6');
      const before = await read();
      if (!(await becomes('hidden'))) failed.push(width + ': the name shows twice at the top');
      if (await page.locator('.chapter-rail button').count() !== 7) failed.push(width + ': missing chapter keys');
      for (const top of [400, 760, 1400, 2400]) {
        await scroll(top);
        if ((await read()) !== before) failed.push(width + ': keys moved at ' + top);
      }
      const hidden = await page.locator('.hero .nameplate').evaluate((e) =>
        e.getBoundingClientRect().bottom <= document.querySelector('#screen').getBoundingClientRect().top);
      if (hidden && !(await becomes('visible'))) failed.push(width + ': scrolling lost the species');
      await scroll(0);
      if ((await read()) !== before) failed.push(width + ': keys moved scrolling back');
      if (!(await becomes('hidden'))) failed.push(width + ': the name stays after scrolling back');
      const key = (chapter) => page.locator('.chapter-rail [aria-controls="' + chapter + '"]');
      for (const name of ['stats', 'field', 'entries', 'defense', 'evolution', 'moves']) {
        await key(name).focus();
        await page.keyboard.press('Enter');
        await page.locator('#' + name).waitFor();
        await settle();
        if (!page.url().endsWith('/6#' + name)) failed.push(width + ': URL lost ' + name);
        if (!(await becomes('visible'))) failed.push(width + ': missing species on ' + name);
        if (await key(name).getAttribute('aria-current') !== 'location') failed.push(width + ': wrong selection on ' + name);
        if (await page.evaluate(() => document.activeElement.id) !== name) failed.push(width + ': keyboard focus missed ' + name);
        if ((await read()) !== before) failed.push(width + ': keys moved opening ' + name);
        const wide = await page.evaluate(() => ['#screen', '.scene-view', '.chapter', '.records'].some(selector =>
          [...document.querySelectorAll(selector)].some(e => e.offsetWidth && e.scrollWidth > e.clientWidth)));
        if (wide) failed.push(width + ': sideways scroll on ' + name);
        const focused = () => page.evaluate(() =>
          document.activeElement.matches('.specimen-bar [title="Next species"]'));
        await page.keyboard.press('Shift+Tab');
        if (!(await focused())) failed.push(width + ': actions unreachable from ' + name);
        await scroll(1400);
        if ((await read()) !== before || !(await becomes('visible'))) failed.push(width + ': keys or identity moved scrolling ' + name);
        await scroll(0);
        if (!(await focused())) failed.push(width + ': scrolling lost focus on ' + name);
      }
      const visible = await page.locator('.learnset .result').first().evaluate(e => {
        const panel = e.closest('.records').getBoundingClientRect();
        const box = e.getBoundingClientRect();
        return box.top >= panel.top && box.bottom <= panel.bottom && box.bottom <= document.querySelector('.chapter-rail').getBoundingClientRect().top;
      });
      if (!visible) failed.push(width + ': no complete first move');
      const search = page.locator('[aria-label="Search learnset"]');
      for (const query of ['fla', 'flam', 'flamet', 'xyz', 'Fire Blast']) {
        await search.fill(query);
        await settle();
      }
      await page.locator('.learnset .result:has-text("Fire Blast")').first().waitFor();
      await settle();
      if ((await read()) !== before) failed.push(width + ': filtering moves moved the keys');
      await page.goBack();
      await page.locator('#evolution').waitFor();
      await settle();
      if ((await read()) !== before) failed.push(width + ': Back moved the keys');
      const total = await shift();
      if (total >= 0.01) failed.push(width + ': shifted by ' + total);
      await page.reload();
      await page.locator('#evolution .family a').first().waitFor();
      if (!(await becomes('visible'))) failed.push(width + ': reload lost the species');
      await page.locator('.chapter-rail button').first().focus();
      await page.keyboard.press('Shift+Tab');
      if (!(await page.evaluate(() => document.activeElement.closest('#evolution') !== null))) failed.push(width + ': content unreachable by keyboard');
      await page.keyboard.press('ArrowRight');
      await page.waitForURL('**/7#evolution');
      await page.locator('.specimen-bar .identity:has-text("Squirtle")').waitFor();
    }`,
  'direct chapter links paint once, including sparse moves and eight evolutions': `
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const [id, chapter] of [[6, 'stats'], [25, 'field'], [151, 'entries'], [448, 'defense'], [133, 'evolution'], [132, 'moves']]) {
        await page.goto(ORIGIN + '/' + id + '#' + chapter);
        await page.locator('.specimen-bar strong').waitFor();
        await page.locator('#' + chapter).waitFor();
        await settle();
        const total = await shift();
        if (total >= 0.01) failed.push(width + ' #' + chapter + ': shifted by ' + total);
      }
    }`,
  'sliders keep the species and consecutive swipes keep the chapter': `
    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const swipe = async (start, y, end) => {
      for (const [index, x] of [start, (start + end) / 2, end].entries()) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: index ? 'touchMove' : 'touchStart',
          touchPoints: [{ x: Math.round(x), y: Math.round(y) }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await page.goto(ORIGIN + '/6#stats');
    const slider = page.locator('[aria-label="Adjust IV"]');
    await slider.waitFor();
    await settle();
    const box = await slider.boundingBox();
    await swipe(box.x + box.width - 4, box.y + box.height / 2, box.x + 5);
    if (await slider.inputValue() === '31' || !page.url().endsWith('/6#stats')) failed.push('dragging IV changed the species or failed to adjust the stat');
    await swipe(300, 300, 50);
    await page.waitForURL('**/7#stats');
    await page.locator('.specimen-bar strong:has-text("Squirtle")').waitFor();
    await swipe(40, 300, 300);
    await page.waitForURL('**/6#stats');
    await page.locator('.specimen-bar strong:has-text("Charizard")').waitFor();`,
  'the National Dex uses its full width through the last row in both views': `
    for (const width of [320, 640, 896, 934, 1280, 1920]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(ORIGIN + '/dex');
      for (const mode of ['table', 'grid']) {
        await page.locator('[data-testid="dex-view-' + mode + '"]').click();
        await page.locator('.dex-row[data-id="1"]').waitFor();
        await settle();
        const check = await page.evaluate(() => {
          const screen = document.querySelector('#screen');
          const table = document.querySelector('.dex table');
          const row = table.querySelector('.dex-row');
          const rect = row.getBoundingClientRect();
          return {
            wide: screen.scrollWidth > screen.clientWidth || table.scrollWidth > table.clientWidth,
            clipped: row.scrollWidth > row.clientWidth || row.scrollHeight > row.clientHeight,
            pitch: rect.height,
            virtual: table.querySelectorAll('.dex-row').length < 1025,
            columns: [...row.querySelectorAll('.stat')].map(e => e.getBoundingClientRect().top),
            sprite: row.querySelector('.dex-row-sprite').getBoundingClientRect().width,
          };
        });
        if (check.wide || check.clipped || !check.virtual) failed.push(width + ' ' + mode + ': invalid window ' + JSON.stringify(check));
        if (mode === 'table' && (check.columns.length !== 6 || new Set(check.columns).size !== 1 || check.pitch !== (width === 320 ? 104 : 72) || (width >= 640 && check.sprite < 64))) failed.push(width + ': malformed stats row');
        if (mode === 'table') {
          await page.evaluate(() => {
            const viewport = document.querySelector('#screen');
            viewport.scrollTop = viewport.scrollHeight * 988 / 1025;
          });
          const name = page.locator('.dex-row[data-id="989"] .dex-row-name');
          await name.waitFor();
          if (await name.evaluate(e => e.scrollWidth > e.clientWidth)) failed.push(width + ': Sandy Shocks is truncated');
        }
        await page.evaluate(() => { const screen = document.querySelector('#screen'); screen.scrollTop = screen.scrollHeight; });
        await page.locator('.dex-row[data-id="1025"]').waitFor();
        await settle();
        if (!(await page.locator('.dex-row[data-id="1025"]').evaluate(row => {
          const bottom = row.getBoundingClientRect().bottom;
          return bottom <= document.querySelector('#screen').getBoundingClientRect().bottom + 1;
        }))) failed.push(width + ' ' + mode + ': last row cut off');
        await page.evaluate(() => { document.querySelector('#screen').scrollTop = 0; });
        await page.locator('.dex-row[data-id="1"]').waitFor();
      }
    }`,
  'the longest entries fit the space the header keeps for them': `
    for (const [width, height] of [[1440, 900], [1280, 720], [390, 844], [320, 844]]) {
      await page.setViewportSize({ width, height });
      for (const [id, entries] of [[2, [7, 10]], [3, [0]], [25, [13]], [28, [10]]]) {
        await species('/' + id);
        const tall = () => page.evaluate(() => Math.round(document.querySelector('.hero').getBoundingClientRect().height));
        const start = await tall();
        for (let index = 0; index <= Math.max(...entries); index += 1) {
          if (index) await page.getByRole('button', { name: 'Next entry' }).click();
          if (!entries.includes(index)) continue;
          await settle();
          const over = await page.evaluate(() => {
            const text = document.querySelector('.entry .flavor-text').getBoundingClientRect().bottom;
            const next = document.querySelector('.terrain-label').getBoundingClientRect();
            const entry = document.querySelector('.entry').getBoundingClientRect();
            return Math.round(text - (next.top >= entry.top ? Math.min(next.top, entry.bottom) : entry.bottom));
          });
          if (over > 0) failed.push(width + ' #' + id + ' entry ' + (index + 1) + ': ' + over + 'px cut off');
          if ((await tall()) !== start) failed.push(width + ' #' + id + ' entry ' + (index + 1) + ' resizes the header');
        }
      }
    }`,
  'both party pickers scroll on and find a Japanese name': `
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const open of ['.party-label', 'button:has-text("Add a member")']) {
      await page.goto(ORIGIN + '/party');
      await page.locator(open).first().click();
      const rows = page.locator('dialog button[aria-label^="Choose "]');
      await rows.first().waitFor();
      const first = await rows.count();
      await page.evaluate(() => { const list = document.querySelector('dialog .sheet-content'); list.scrollTop = list.scrollHeight; });
      await page.waitForFunction((n) => document.querySelectorAll('dialog button[aria-label^="Choose "]').length > n, first).catch(() => failed.push(open + ' stops at ' + first));
      await page.locator('dialog input[type="search"]').fill('ピカチュウ');
      await page.getByRole('button', { name: 'Choose Pikachu' }).waitFor().catch(() => failed.push(open + ' does not find ピカチュウ'));
    }`,
  'a species never visited opens offline after a reload': `
    await species('/6');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const engine = async () => {
        for (const name of await caches.keys())
          for (const { url } of await (await caches.open(name)).keys())
            if (url.includes('offline-graphql')) return true;
        return false;
      };
      for (const stop = performance.now() + 15000; !(await engine()); await new Promise((done) => setTimeout(done, 100)))
        if (performance.now() > stop) throw new Error('the offline engine was never cached');
    });
    await page.reload();
    await page.locator('[data-testid="flavor-text"]').waitFor();
    await page.context().setOffline(true);
    await page.goto(ORIGIN + '/448');
    await page.locator('.nameplate:has-text("Lucario")').waitFor().catch(() => failed.push('Lucario did not open'));
    await page.locator('.chapter-rail [aria-controls="moves"]').click();
    await page.locator('#moves .games .game-mark').first().waitFor();
    await page.locator('#moves .result').first().waitFor();`,
};

/** A free port for the preview server. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const listener = createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const address = listener.address();
      listener.close(() => {
        resolve(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
  });
}

/** Polls the preview until it answers. */
async function serving(url: string, deadline: number): Promise<void> {
  const ready = await fetch(url).then(
    (response) => response.ok,
    () => false,
  );
  if (ready) return;
  if (Date.now() > deadline) throw new Error('the preview server did not start');
  await new Promise((resolve) => setTimeout(resolve, 100));
  await serving(url, deadline);
}

/** Runs one probe in its own session and returns what failed. */
async function probe(url: string, body: string, index: number): Promise<readonly string[]> {
  const session = `-s=pokedex-check-${String(process.pid)}-${String(index)}`;
  const code = `async (page) => {
    const ORIGIN = ${JSON.stringify(url)};
    const failed = [];
    ${PRELUDE}
    ${body}
    return JSON.stringify([...failed, ...errors]);
  }`;
  try {
    await run('playwright-cli', [session, 'open', 'about:blank']);
    const { stdout } = await run('playwright-cli', [session, '--raw', 'run-code', code]);
    const parsed: unknown = JSON.parse(stdout);
    const failed: unknown = typeof parsed === 'string' ? JSON.parse(parsed) : parsed;
    return Array.isArray(failed) ? failed.map(String) : [stdout];
  } catch (error) {
    const output: unknown =
      typeof error === 'object' && error !== null ? Reflect.get(error, 'stdout') : undefined;
    return [typeof output === 'string' && output !== '' ? output : String(error)];
  } finally {
    await run('playwright-cli', [session, 'close']).catch(() => undefined);
  }
}

const port = await freePort();
const origin = `http://127.0.0.1:${String(port)}`;
const server = spawn(
  process.execPath,
  [VITE, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { cwd: APP_DIR, stdio: 'ignore' },
);
try {
  await serving(origin, Date.now() + 30_000);
  const results = await Promise.all(
    Object.entries(PROBES).map(async ([name, body], index) => ({
      name,
      failed: await probe(origin, body, index),
    })),
  );
  for (const { name, failed } of results) {
    console.log(`${failed.length === 0 ? 'PASS' : 'FAIL'} ${name}`);
    for (const line of failed) console.log(`     ${line}`);
  }
  if (results.some(({ failed }) => failed.length > 0)) process.exitCode = 1;
} finally {
  server.kill();
}
