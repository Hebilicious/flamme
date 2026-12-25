/**
 * What only a real browser can show about the built app, measured in Chromium through
 * `playwright-cli`: that the overview fits the screen, nothing shifts, the chapter bar stays put, the
 * longest Pokédex entries fit their space, both party pickers scroll, teams live on the device, and the
 * app opens offline.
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
  /** Saves teams before the app starts, unless the browser already has some. */
  const teams = (saved) => page.addInitScript((list) => {
    const key = 'flamme.pokedex.teams.v2';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ activeTeamId: list[0].id, teams: list }));
  }, saved);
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
  'the theme switch focus ring and first move fit in both phone orientations': `
    for (const [width, height] of [[360, 640], [667, 375], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await page.goto(ORIGIN + '/342#moves');
      const first = page.locator('.learnset .result').first();
      await first.waitFor();
      const toggle = page.getByRole('switch', { name: 'Dark mode' });
      await toggle.focus();
      const clear = await toggle.evaluate(el => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        return box.top >= ring && box.right + ring <= innerWidth &&
          box.bottom + ring <= document.querySelector('main').getBoundingClientRect().top;
      });
      if (!clear) failed.push(width + ': theme switch focus ring crossed the edge of the lid');
      if (!(await first.evaluate(el => el.getBoundingClientRect().bottom <= el.closest('.scene-view').getBoundingClientRect().bottom)))
        failed.push(width + ': filters pushed the first move off the screen');
    }`,
  'phones have no sideways scroll': `
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const path of ['/6', '/dex', '/party', '/types', '/moves', '/abilities', '/items']) {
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
      const list = page.locator('.learnset .records');
      const range = await list.evaluate(e => [e.clientHeight, e.scrollHeight, e.querySelectorAll('.result').length]);
      if (range[0] >= range[1] || range[2] >= 83) failed.push(width + ': learnset expanded past its viewport');
      await list.locator('.result').first().focus();
      await page.keyboard.press('End');
      const last = list.locator('.result').last();
      if (!(await last.evaluate(e => e === document.activeElement && e.dataset.index === '82' && e.getBoundingClientRect().bottom <= e.closest('.records').getBoundingClientRect().bottom + 1)))
        failed.push(width + ': End missed the last move');
      if (width < 700) {
        await page.keyboard.press('Enter');
        await page.locator('.learnset .dismiss').waitFor();
        await settle();
        if (await page.locator('.learnset .filter-toggle').isVisible() || await page.locator('.methods').isVisible()) failed.push(width + ': filters obscure the move inspector');
        if (!await page.locator('.cartridge').isVisible()) failed.push(width + ': inspector lost the generation and game');
        await page.keyboard.press('Escape');
        await last.waitFor();
        await settle();
        if (!(await last.evaluate(e => document.activeElement === e))) failed.push(width + ': Back lost the last move');
      }
      await page.keyboard.press('Home');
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
  'the scrolled overview names the species after an error screen': `
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ORIGIN + '/1026');
    await page.locator('.error-list').waitFor();
    await page.keyboard.press('ArrowLeft');
    await page.locator('.hero .nameplate:has-text("Pecharunt")').waitFor();
    await page.evaluate(() => { document.querySelector('#screen').scrollTop = 2000; });
    await page.locator('.specimen-bar .identity:has-text("Pecharunt")').waitFor();`,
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
    await page.addInitScript(() => localStorage.setItem('flamme.pokedex.teams.v2', JSON.stringify({ activeTeamId:'first',teams:[{ id:'first',name:'Team',members:[] }] })));
    for (const open of ['.party-label', 'button:has-text("Add a member")']) {
      await page.goto(ORIGIN + '/party');
      await page.locator(open).first().click();
      const rows = page.locator('dialog button[aria-label^="Choose "]');
      await rows.first().waitFor();
      await page.evaluate(() => { const list = document.querySelector('dialog .picker-window'); list.scrollTop = list.scrollHeight; });
      await page.getByRole('button', { name: 'Choose Pecharunt' }).waitFor().catch(() => failed.push(open + ' stops before Pecharunt'));
      await page.locator('dialog input[type="search"]').fill('ピカチュウ');
      await page.getByRole('button', { name: 'Choose Pikachu' }).waitFor().catch(() => failed.push(open + ' does not find ピカチュウ'));
    }`,
  'keyboard selection follows the full roster and restores the opening slot': `
    await page.setViewportSize({width:934,height:880});
    await page.addInitScript(() => localStorage.setItem('flamme.pokedex.teams.v2', JSON.stringify({ activeTeamId:'first',teams:[{ id:'first',name:'Team',members:[] }] })));
    await page.goto(ORIGIN+'/party');
    const press = key => page.keyboard.press(key);
    const active = async (name) => {
      const input = page.getByRole('combobox', {name:'Search species'});
      await input.waitFor();
      const label = await input.evaluate(el => {
        if (document.activeElement !== el) return 'focus left search';
        const row=document.getElementById(el.getAttribute('aria-activedescendant'));
        if (row?.getAttribute('aria-selected') !== 'true') return 'no announced highlight';
        const bounds=row.closest('.picker-window').getBoundingClientRect();
        const box=row.getBoundingClientRect();
        if (box.top < bounds.top-1 || box.bottom > bounds.bottom+1) return 'row outside picker';
        return row.getAttribute('aria-label');
      });
      if (!label?.startsWith(name+', ')) failed.push(name+' expected, got '+label);
    };
    const focused = async (label) => {
      if (!(await page.locator('[aria-label="'+label+'"]').evaluate(el=>document.activeElement===el)))
        failed.push('focus missed '+label);
    };
    await page.locator('[aria-label="Add member to slot 1"]').focus();
    await press('Enter');
    await active('Bulbasaur');
    for(const [key,name] of [['ArrowDown','Ivysaur'],['ArrowUp','Bulbasaur'],['PageDown','Charizard'],['PageUp','Bulbasaur'],['End','Pecharunt'],['Home','Bulbasaur']]){
      await press(key);
      await active(name);
    }
    await press('Escape');
    await focused('Add member to slot 1');
    await press('Enter');
    await active('Bulbasaur');
    await page.keyboard.type('chariz');
    await active('Charizard');
    await press('Enter');
    await focused('Add member to slot 2');
    await settle();
    if(await shift()>=0.01)failed.push('picker or first addition shifted');
    await press('Enter');
    await active('Bulbasaur');
    if(!(await page.getByRole('button',{name:'Choose Charizard'}).isDisabled()))failed.push('duplicate available');
    await press('Escape');
    await focused('Add member to slot 2');
    await page.locator('[aria-label="Replace Charizard"]').focus();
    await press('Enter');
    await active('Bulbasaur');
    await press('Escape');
    await focused('Replace Charizard');
    await press('Enter');
    await active('Bulbasaur');
    await page.keyboard.type('pika');
    await active('Pikachu');
    await press('Enter');
    await focused('Edit Pikachu loadout');
    await page.locator('.party-label').click();
    await active('Bulbasaur');
    await press('End');
    await active('Pecharunt');
    await press('Enter');
    await page.locator('dialog [aria-label="Remove #1025"]').waitFor();
    await active('Bulbasaur');
    await press('Escape');
    if (!(await page.locator('.party-label').evaluate(el=>document.activeElement===el)))failed.push('focus missed Battle Box');`,
  'a loadout opens from a press that slides, and right after navigating': `
    await page.setViewportSize({ width: 934, height: 880 });
    await page.addInitScript(() => {
      localStorage.setItem('flamme.pokedex.teams.v2', JSON.stringify({
        activeTeamId: 'a', teams: [{ id: 'a', name: 'A', members: [{ id: 6 }, { id: 25 }] }],
      }));
    });
    const key = page.locator('[aria-label="Edit Charizard loadout"]');
    const sheet = page.locator('dialog.loadout');
    const press = async (slide) => {
      const box = await key.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + slide, y, { steps: 4 });
      await page.mouse.up();
      await sheet.waitFor();
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
    };
    await species('/6');
    await page.evaluate(() => document.querySelector('a[href="/party"]').click());
    await key.waitFor();
    await press(0);
    await press(12);
    const card = (name) => page.locator('[aria-label="Replace ' + name + '"]');
    await card('Pikachu').dragTo(card('Charizard'));
    await page.locator('.slot[data-member]').first().locator('[aria-label="Replace Pikachu"]').waitFor();`,
  'a visible move or ability shows its species at once, from one batched read': `
    await page.setViewportSize({ width: 934, height: 880 });
    const batches = [];
    page.on('request', (request) => {
      if (/_Missing_Query"/.test(request.postData() ?? '')) batches.push(Object.keys(JSON.parse(request.postData()).variables).length);
    });
    for (const path of ['/moves', '/abilities']) {
      batches.length = 0;
      const warmed = page.waitForResponse((response) => (response.request().postData() ?? '').includes('"slug_5"'));
      await page.goto(ORIGIN + path);
      await (await warmed).finished();
      await settle();
      const seen = await page.evaluate(async () => {
        const frame = () => new Promise((done) => requestAnimationFrame(done));
        const states = [];
        for (const at of [3, 5, 7]) {
          const row = document.querySelectorAll('.records .item')[at];
          const name = row.querySelector('strong').textContent.trim();
          row.click();
          do {
            await frame();
            if (document.querySelector('.place')) states.push(name + ' waited');
          } while (document.querySelector('.inspector h2').textContent.trim() !== name);
          if (!document.querySelector('.inspector .tile')) states.push(name + ' has no species');
        }
        return states;
      });
      failed.push(...seen.map((state) => path + ': ' + state));
      if (batches.length > 2 || Math.max(...batches) > 40) failed.push(path + ': read in batches of ' + batches.join(', '));
    }`,
  'browsing saved species on touch keeps the keyboard closed until search is requested': `
    await page.setViewportSize({ width: 360, height: 800 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await page.goto(ORIGIN + '/6#moves');
    const favorites = page.getByRole('dialog', { name: 'Favorites' });
    const check = async (source) => {
      await page.waitForURL('**/6?sheet=favorites#moves');
      if (await favorites.evaluate(el => !el.contains(document.activeElement) || document.activeElement.matches('input')))
        failed.push(source + ' did not keep focus in Favorites and off the keyboard');
    };
    await page.getByTestId('favorites-count').click();
    await check('dock');
    await page.keyboard.press('Escape');
    await page.waitForURL('**/6#moves');
    await page.getByRole('button', { name: 'Add favorite' }).click();
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('button', { name: 'Favorites', exact: true }).click();
    await favorites.getByRole('link').waitFor();
    await check('Tools');
    const search = favorites.getByRole('searchbox');
    await search.click();
    await page.setViewportSize({ width: 360, height: 440 });
    if (!(await search.isVisible()) || !(await search.evaluate(el => el === document.activeElement)))
      failed.push('Favorites disappeared when the keyboard reduced the viewport');
    await page.setViewportSize({ width: 360, height: 800 });
    await search.fill('char');
    await favorites.getByRole('link', { name: /Charizard/ }).click();
    await page.waitForURL('**/6');
    await page.goBack();
    await page.waitForURL('**/6#moves');
    if (await favorites.isVisible()) failed.push('Back reopened Favorites');
    await page.locator('.party-label').click();
    const picker = page.getByRole('combobox', { name: 'Search species' });
    if (await picker.evaluate(el => el === document.activeElement)) failed.push('Battle Box opened the keyboard');`,
  'dialogs open from their URL, and Back closes them': `
    await page.setViewportSize({ width: 934, height: 880 });
    await page.addInitScript(() => {
      localStorage.setItem('flamme.pokedex.teams.v2', JSON.stringify({
        activeTeamId: 'a', teams: [{ id: 'a', name: 'A', members: [{ id: 6, item: 'leftovers' }] }],
      }));
    });
    const dialog = page.locator('dialog[open]');
    for (const path of ['/party?sheet=loadout-6', '/party?sheet=slot-2', '/moves?sheet=filters', '/6?sheet=generation#moves', '/133?sheet=evolve-134#evolution', '/6?sheet=stat-rules#stats', '/dex?sheet=sort', '/dex?sheet=party', '/dex?sheet=search', '/types?sheet=lookup', '/types?type=fire&sheet=pairings']) {
      await page.goto(ORIGIN + path);
      await dialog.waitFor().catch(() => failed.push(path + ' opened nothing'));
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      await page.waitForURL((url) => !url.searchParams.has('sheet'));
    }
    await page.goto(ORIGIN + '/party');
    await page.locator('[aria-label="Edit Charizard loadout"]').click();
    await dialog.waitFor();
    await page.waitForURL('**/party?sheet=loadout-6');
    await page.goBack();
    await dialog.waitFor({ state: 'detached' });
    if (!page.url().endsWith('/party')) failed.push('Back left the party: ' + page.url());
    await page.locator('.party-label').click();
    await page.locator('dialog a[href^="/6"]').first().click();
    await page.waitForURL((url) => url.pathname === '/6');
    await page.goBack();
    await page.waitForURL((url) => url.pathname === '/party');
    if (page.url().includes('sheet')) failed.push('Back reopened a dialog the reader had left');
    await page.goto(ORIGIN + '/dex');
    await page.goto(ORIGIN + '/types?type=fire');
    await page.locator('[aria-label="Compare second types"]').click();
    await page.waitForURL('**/types?type=fire&sheet=pairings');
    await page.locator('.partners button[data-type="ground"]').click();
    await page.waitForURL('**/types?type=fire&type2=ground');
    await dialog.waitFor({ state: 'detached' });
    await page.goBack();
    await page.waitForURL('**/dex');
    await page.goto(ORIGIN + '/6#moves');
    await page.locator('[aria-label="Search learnset"]').fill('fire');
    await page.waitForURL('**/6?q=fire#moves');
    await page.reload();
    await page.locator('.learnset .result:has-text("Fire")').first().waitFor();
    if (await page.locator('[aria-label="Search learnset"]').inputValue() !== 'fire') failed.push('a reload lost the filter');
    await page.goto(ORIGIN + '/party?sheet=loadout-6');
    await page.locator('dialog button[aria-label="Held item"]').click();
    const icons = await page.locator('dialog .options .item-icon').evaluateAll((all) => all.map((icon) => icon.offsetWidth));
    if (!icons.length || icons.some((width) => width !== 32)) failed.push('item icons are ' + [...new Set(icons)].join(', ') + ' px wide');`,
  'an older saved team trains at level 50 with the Champions point budget': `
    await page.setViewportSize({width:934,height:880});
    await page.addInitScript(() => {
      if (!localStorage.getItem('flamme.pokedex.teams.v2')) localStorage.setItem('flamme.pokedex.teams.v2',JSON.stringify({
        activeTeamId:'old',teams:[{id:'old',name:'Original',members:[{id:6,moves:['roost'],ability:'blaze'}]}],
      }));
    });
    await page.goto(ORIGIN+'/party');
    const open=async()=>{
      await page.locator('[aria-label="Edit Charizard loadout"]').click();
      await page.locator('[aria-label="Remove Roost"]').waitFor();
    };
    await open();
    const slider = label=>page.getByRole('slider',{name:label+' Stat Points'});
    const value = async(label,n,result)=>{
      const current=await slider(label).inputValue();
      const total=await page.locator('output[aria-label="'+label+' at level 50"]').innerText();
      if(current!==String(n)||total!==String(result))failed.push(label+' '+current+' → '+total);
    };
    await value('HP',0,153);
    await slider('HP').press('End');
    await value('HP',32,185);
    await page.getByRole('button',{name:'Decrease HP'}).click();
    await value('HP',31,184);
    await slider('HP').press('ArrowRight');
    const rect=await slider('Atk').boundingBox();
    await page.mouse.move(rect.x+4,rect.y+rect.height/2);
    await page.mouse.down();
    await page.mouse.move(rect.x+rect.width-2,rect.y+rect.height/2);
    await page.mouse.up();
    await value('Atk',32,136);
    await slider('Spe').press('End');
    await value('Spe',2,122);
    await settle();
    if(await shift()>=0.01)failed.push('training shifted');
    if(!(await page.getByRole('button',{name:'Increase Spe'}).isDisabled()))failed.push('exceeded 66');
    await page.reload();
    await page.locator('[aria-label="Remove Roost"]').waitFor();
    await value('HP',32,185);
    await value('Spe',2,122);`,
  'a scrolled record keeps its mark and name without displacing the page': `
    for (const [width, height] of [[934, 740], [390, 740]]) {
      for (const path of ['/moves?move=thunderbolt', '/abilities?ability=pressure', '/items?item=water-stone', '/6?move=fire-blast#moves']) {
        const learnset = path.endsWith('#moves');
        await page.setViewportSize({width, height: learnset ? 514 : height});
        await page.goto(ORIGIN + path);
        const panel = page.locator(learnset ? '.learnset .effect' : '.inspector');
        await panel.locator(learnset ? 'h2' : '.holders a, .paths a').first().waitFor();
        await settle();
        const name = await panel.locator('h2').innerText();
        const bar = panel.locator('.record-name');
        if (await bar.isVisible()) failed.push(path + ' duplicates its title');
        const measure = () => panel.evaluate(el => {
          const box = el.getBoundingClientRect();
          const title = el.querySelector('h2').getBoundingClientRect();
          return [box.x, box.y, box.width, box.height, title.top + el.scrollTop, title.left, title.width];
        });
        const before = await measure();
        await panel.evaluate(el => el.scrollTop = el.scrollHeight);
        await settle();
        const shown = await panel.evaluate((el, name) => {
          const box = el.getBoundingClientRect();
          const bar = el.querySelector('.record-name');
          const rect = bar?.getBoundingClientRect();
          return bar?.innerText.trim() === name && bar.querySelector('svg, .item-icon') &&
            rect.height > 0 && rect.top >= box.top && rect.bottom <= box.bottom &&
            el.querySelector('h2').getBoundingClientRect().bottom <= box.top;
        }, name);
        if (!shown) failed.push(width + ': lost ' + name);
        if (JSON.stringify(before) !== JSON.stringify(await measure()) || await shift() >= 0.01)
          failed.push(width + ': ' + name + ' moved when pinned');
        await panel.evaluate(el => el.scrollTop = 0);
        await settle();
        if (await bar.isVisible()) failed.push(path + ' duplicates its title on return');
      }
    }`,
  'changing generation, game and filters leaves the learnset in place': `
    for (const [width, height] of [[1440, 900], [934, 880], [390, 844]]) {
      await page.setViewportSize({width, height});
      await page.goto(ORIGIN + '/6?gen=1#moves');
      await page.locator('#moves .result').first().waitFor();
      await settle();
      await page.evaluate(() => window.shift = 0);
      const geometry = () => page.evaluate(() => ['.specimen-bar','.chapter-rail','.learnset .records','.methods','[aria-label="Search learnset"]'].map(selector => {
        const b = document.querySelector(selector).getBoundingClientRect();
        return [b.x, b.y, b.width, b.height];
      }));
      const before = JSON.stringify(await geometry());
      const check = async label => {
        await settle();
        if (JSON.stringify(await geometry()) !== before) failed.push(width + ': ' + label + ' moved the list');
      };
      const cartridge = page.locator('button.cartridge');
      for (const [gen, label] of [[4, 'Gen IV'], [9, 'Gen IX'], [1, 'Gen I']]) {
        await cartridge.press('Enter');
        await page.locator('[data-testid="species-gen-' + gen + '"]').press('Enter');
        await page.waitForURL(url => url.searchParams.get('gen') === String(gen));
        await cartridge.getByText(label, {exact: true}).waitFor();
        if (!await cartridge.evaluate(el => document.activeElement === el)) failed.push(width + ': generation lost focus');
        await check('Gen ' + gen);
      }
      await cartridge.click();
      await page.locator('.games button[aria-label="Yellow"]').click();
      await cartridge.getByText('Yellow').filter({visible:true}).waitFor();
      await check('Yellow');
      await page.locator('.methods button[aria-label="TM"]').click();
      await check('TM');
      await page.locator('.learnset .filter-toggle').click();
      await page.locator('.filters [aria-label="Special"]').click();
      await page.locator('.filters .primary').click();
      await check('Special');
      const total = await shift();
      if (total >= 0.01) failed.push(width + ': learnset shifted by ' + total);
      await page.goto(ORIGIN + '/931?gen=1#moves');
      await cartridge.getByText('No Gen I', {exact: true}).waitFor();
      await cartridge.getByText('Gen IX', {exact: true}).waitFor();
      await check('Gen I unavailable');
      await cartridge.click();
      await page.locator('[data-testid="species-gen-9"]').click();
      await page.waitForURL(url => url.searchParams.get('gen') === '9');
      await check('Gen IX available');
    }`,
  'species screens fit without a short scrollbar': `
    for (const [id, chapter] of [[488, 'overview'], [6, 'stats'], [931, 'field'], [25, 'entries'], [6, 'defense'], [133, 'evolution'], [150, 'moves'], [132, 'moves']]) {
      const path = '/' + id + (chapter === 'overview' ? '' : '#' + chapter);
      await page.goto(ORIGIN + path);
      await page.locator('.nameplate .display').waitFor({state: 'attached'});
      await page.locator('#' + chapter).waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      for (const [width, height] of [[320,844],[390,668],[390,844],[760,700],[934,700],[934,880],[1024,700],[1120,720],[1280,768],[1440,900],[1920,1080]]) {
        await page.setViewportSize({width, height});
        await settle();
        const short = await page.evaluate(() => [...document.querySelectorAll('*')].flatMap(el => {
          if (!el.clientHeight) return [];
          const style = getComputedStyle(el);
          const x = /auto|scroll/.test(style.overflowX) ? el.scrollWidth - el.clientWidth : 0;
          const y = /auto|scroll/.test(style.overflowY) ? el.scrollHeight - el.clientHeight : 0;
          return (x > 0 && x <= 80) || (y > 0 && y <= 80) ? [(el.id || el.className) + ' ' + x + '×' + y + 'px'] : [];
        }));
        if (short.length) failed.push(width + '×' + height + ' ' + path + ': ' + short.join(', '));
      }
    }`,
  'tool screens stay put through selection and local filtering': `
    for(const [width,height] of [[934,880],[390,844],[320,844]]) {
      await page.setViewportSize({width,height});
      for(const [path,term] of [['moves','thunderbolt'],['abilities','air'],['items','stone']]){
        await page.goto(ORIGIN+'/'+path);
        const row=page.locator('.result').nth(2);
        await row.waitFor();
        await settle();
        await row.click();
        await page.locator('.chosen .inspector h2').waitFor();
        await settle();
        if(width<700)await page.getByRole('button',{name:'Close details'}).click();
        await page.locator('.controls input').fill(term);
        await page.waitForURL(url=>url.searchParams.get('q')===term);
        await settle();
        const total=await shift();
        if(total>=0.01)failed.push(width+' '+path+' moved '+total);
        const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('#screen,.scene-view,.records,.inspector,.pockets')).some(e=>e.clientWidth && e.scrollWidth>e.clientWidth));
        if(overflow)failed.push(width+' '+path+' overflow');
      }
      await page.goto(ORIGIN+'/types?type=fire&type2=flying&attack=rock');
      await page.locator('.reading:has-text("4×")').waitFor();
      await page.getByRole('button',{name:'ground against fire / flying 0×'}).click();
      await page.locator('.reading strong:has-text("0×")').waitFor();
      await page.getByRole('button',{name:'grass against fire / flying ¼×'}).click();
      await page.locator('.reading strong:has-text("¼×")').waitFor();
      await settle();
      if(await shift()>=0.01)failed.push(width+' type chart shifted');
    }`,
  'type keys fit and the chosen pair survives chart navigation and Back': `
    const roster=await (await page.request.post(ORIGIN+'/graphql',{
      data:{query:'query ExampleTypes { speciesList(limit: 1025) { id types } }'},
    })).json();
    const typing=new Map(roster.data.speciesList.map(s=>[s.id, s.types.map(t=>t.toLowerCase()).sort().join('/')]));
    const example=async types=>{
      const image=page.locator('.scope img');
      await image.waitFor();
      const id=Number((await image.getAttribute('src')).split('/').pop().split('.')[0]);
      if(typing.get(id)!==types)failed.push(id+' has '+typing.get(id)+' instead of '+types);
      return id;
    };
    const fits=async label=>{
      await settle();
      const broken=await page.evaluate(()=>{
        const problems=[];
        for(const el of document.querySelectorAll('#screen,.scene-view,.chart button,#defense button')){
          if(el.clientWidth&&(el.scrollWidth>el.clientWidth||el.scrollHeight>el.clientHeight))
            problems.push((el.id||el.className)+' overflow');
        }
        for(const el of document.querySelectorAll('.pair button,.hit,.source,.opponent,.cell,.selector button,.keypad button,.matrix button')){
          if(!el.clientWidth)continue;
          const box=el.getBoundingClientRect();
          const nodes=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
          for(let node=nodes.nextNode();node;node=nodes.nextNode()){
            if(!node.textContent.trim())continue;
            const text=document.createRange();
            text.selectNodeContents(node);
            if(!text.getClientRects().length)continue;
            const rect=text.getBoundingClientRect();
            if(text.getClientRects().length>1||rect.left<box.left||rect.right>box.right||rect.top<box.top||rect.bottom>box.bottom)
              problems.push(node.textContent+' outside its key');
          }
        }
        return problems;
      });
      if(broken.length)failed.push(label+' '+broken.join(', '));
    };
    for(const [width,height] of [[1440,900],[1280,720],[934,880],[390,844],[320,844]]){
      await page.setViewportSize({width,height});
      await page.goto(ORIGIN+'/types?type=fire&type2=flying&attack=rock');
      await page.evaluate(()=>document.fonts.ready.then(()=>true));
      const first=await example('fire/flying');
      await page.getByRole('button',{name:'Show another Pokémon'}).click();
      const next=await example('fire/flying');
      if(first===next)failed.push('the dice repeated '+first);
      await fits(width+' matchups');
      await page.getByRole('button',{name:'Full chart'}).press('Enter');
      await page.waitForURL(url=>url.searchParams.get('view')==='chart');
      await page.locator('.selector button:focus[aria-label="Attack with rock"]').waitFor();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await page.waitForURL(url=>url.searchParams.get('attack')==='steel');
      await page.locator('.cell[aria-pressed=true][aria-label="steel against fire ½×"]').waitFor();
      await fits(width+' chart');
      await page.goBack();
      await page.locator('.reading strong:has-text("4×")').waitFor();
      if(await example('fire/flying')!==next)failed.push('the portrait changed on Back');
      await page.goForward();
      await page.locator('.selector button[data-type=water]').click();
      await page.locator('.cell[data-type=ground]').click();
      await page.waitForURL(url=>url.searchParams.get('attack')==='water'&&url.searchParams.get('type')==='ground');
      await page.getByRole('button',{name:'Matchups'}).click();
      await page.waitForURL(url=>!url.searchParams.has('view'));
      await page.locator('.match a[href="/dex?type=ground&type2=flying"]').waitFor();
      await fits(width+' changed pair');
      await page.locator('.keypad button[data-type=grass]').click();
      await page.locator('.match a[href="/dex?type=grass"]').waitFor();
      await example('grass');
      await page.locator('[aria-label="Add a second type"]').click();
      await page.locator('.keypad button[data-type=fighting]').click();
      await page.locator('.match a[href="/dex?type=grass&type2=fighting"]').waitFor();
      await example('fighting/grass');
      await fits(width+' grass and fighting');
      if(await shift()>=0.01)failed.push(width+' chart shifted');
    }
    await page.goto(ORIGIN+'/6#defense');
    await page.locator('#defense .matrix button').first().waitFor();
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    for(const width of [320,390,480,760,934,960,1024,1120,1280,1440,1920]){
      await page.setViewportSize({width,height:700});
      await fits(width+' Defense');
    }`,
  'the Bag opens offline on its first visit, with the icon sheet and Mega owner': `
    await page.goto(ORIGIN+'/types');
    await page.locator('.keypad').waitFor();
    await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
    await page.waitForFunction(async()=>!!navigator.serviceWorker.controller && !!await caches.match('/items.webp'));
    await page.context().setOffline(true);
    await page.goto(ORIGIN+'/items?item=charizardite-y');
    await page.locator('.bag-detail h2:has-text("Charizardite Y")').waitFor();
    await page.locator('.bag-detail a[href="/6"]').waitFor();
    const size=await page.locator('.tray .item-icon').evaluate(async el=>{
      const source=getComputedStyle(el).backgroundImage;
      const img=new Image();
      img.src=source.slice(5,-2);
      await img.decode();
      return img.naturalWidth;
    });
    if(size!==32*48)failed.push('item sheet width '+size);`,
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
    await page.locator('#moves .cartridge').click();
    await page.locator('#moves .games .game-mark').first().waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#moves .result').first().waitFor();`,
  'a loadout edited offline survives a reload, with nothing waiting to sync': `
    await teams([{ id: 'a', name: 'A', members: [{ id: 448, moves: ['aura-sphere'] }] }]);
    await page.goto(ORIGIN + '/types');
    await page.locator('.keypad').waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.waitForFunction(async () => {
      for (const name of await caches.keys())
        for (const { url } of await (await caches.open(name)).keys())
          if (url.includes('offline-graphql')) return !!navigator.serviceWorker.controller;
      return false;
    });
    await page.context().setOffline(true);
    await page.goto(ORIGIN + '/party?sheet=loadout-448');
    const hp = page.getByRole('slider', { name: 'HP Stat Points' });
    await page.locator('dialog h2:has-text("Lucario")').waitFor();
    await page.getByRole('button', { name: 'Inner Focus' }).click();
    await hp.press('End');
    const kept = async (when) => {
      await page.locator('dialog [aria-label="Inner Focus"][aria-pressed="true"]').waitFor();
      await page.locator('output[aria-label="HP at level 50"]:has-text("177")').waitFor();
      if (await hp.inputValue() !== '32') failed.push(when + ': HP holds ' + await hp.inputValue());
      const sync = page.locator('[data-testid="sync-status"]');
      if (await sync.getAttribute('data-pending') !== '0') failed.push(when + ': ' + await sync.innerText());
      if (!(await page.locator('.sync').innerText()).includes('On device')) failed.push(when + ': not on the device');
    };
    await kept('edited');
    await page.reload();
    await kept('reloaded');`,
  'the single party of the first version loads and survives a change': `
    await page.addInitScript(() => {
      if (!localStorage.getItem('flamme.pokedex.teams.v2')) localStorage.setItem('flamme.pokedex.party.v1', '[6,25]');
    });
    await page.goto(ORIGIN + '/party');
    await page.locator('[aria-label="Move down Charizard"]').click();
    await page.locator('.slot').first().locator('[aria-label="Replace Pikachu"]').waitFor();
    await page.reload();
    await page.locator('.slot').first().locator('[aria-label="Replace Pikachu"]').waitFor();
    await page.locator('.slot').nth(1).locator('[aria-label="Replace Charizard"]').waitFor();`,
  'two tabs show and keep each other’s changes': `
    await teams([{ id: 'a', name: 'A', members: [{ id: 6 }, { id: 25 }] }]);
    await page.goto(ORIGIN + '/party?sheet=loadout-6');
    const other = await page.context().newPage();
    await other.goto(ORIGIN + '/party?sheet=loadout-6');
    const pressed = (tab, name) => tab.locator('dialog [aria-label="' + name + '"][aria-pressed="true"]').waitFor();
    await page.getByRole('button', { name: 'Blaze' }).click();
    await pressed(other, 'Blaze');
    await other.getByRole('slider', { name: 'Spe Stat Points' }).press('End');
    await page.locator('output[aria-label="Spe at level 50"]:has-text("152")').waitFor();
    await pressed(page, 'Blaze');
    await other.keyboard.press('Escape');
    await other.locator('[aria-label="Remove Pikachu"]').click();
    await page.locator('[data-member="25"]').waitFor({ state: 'detached' });
    const [member, ...rest] = await page.evaluate(() => JSON.parse(localStorage.getItem('flamme.pokedex.teams.v2')).teams[0].members);
    if (rest.length || member.ability !== 'blaze' || member.points[5] !== 32) failed.push('stored ' + JSON.stringify([member, ...rest]));`,
  'the party stays put while it loads, and every press shows in the next frame': `
    const member = (id) => ({ id, moves: ['roost', 'earthquake', 'crunch'], ability: 'blaze', item: 'leftovers', alignment: 'Jolly' });
    await teams(['a', 'b'].map((id) => ({ id, name: id, members: [6, 25, 9].map(member) })));
    for (const [width, height] of [[1440, 900], [934, 880], [390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const visit of ['first', 'second']) {
        await page.goto(ORIGIN + '/party');
        await page.locator('[data-member="6"] .gear:has-text("Leftovers")').waitFor();
        await page.locator('[data-member="6"] .move-grid:has-text("Roost")').waitFor();
        await settle();
        if (await shift() >= 0.01) failed.push(width + ' ' + visit + ' visit shifted by ' + await shift());
      }
      const late = await page.evaluate(async () => {
        const find = (selector) => document.querySelector(selector);
        const order = () => [...document.querySelectorAll('.slot[data-member]')].map((slot) => slot.dataset.member).join();
        const presses = [
          ['Move down Charizard', () => order() === '25,6,9'],
          ['Remove Blastoise', () => order() === '25,6'],
          ['Switch to b', () => order() === '6,25,9' && find('.team-choice.is-on').textContent.includes('b')],
        ];
        const missed = [];
        for (const [label, shown] of presses) {
          await new Promise((done) => requestAnimationFrame(done));
          find('[aria-label="' + label + '"]').click();
          await new Promise((done) => requestAnimationFrame(done));
          if (!shown()) missed.push(label);
        }
        return missed;
      });
      failed.push(...late.map((label) => width + ': ' + label + ' came late'));
      await page.evaluate(() => localStorage.removeItem('flamme.pokedex.teams.v2'));
    }`,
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
