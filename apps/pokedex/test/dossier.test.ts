import { flushPromises } from '@vue/test-utils';
import { graphql } from 'graphql';
import type * as Three from 'three';
import {
  AnimationClip,
  Box3,
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  NumberKeyframeTrack,
  Texture,
  Vector3,
  type Scene,
  type PerspectiveCamera,
} from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpError, type TransportFn } from '@flamme-graphql/runtime';
import { memoryAdapter } from '@flamme-graphql/local';
import { createContext } from '../server/context.js';
import { createSchema } from '../server/schema.js';
import CryOscilloscope from '../src/components/CryOscilloscope.vue';
import HoloSpecimenCard from '../src/components/HoloSpecimenCard.vue';
import Specimen3DStudio from '../src/components/Specimen3DStudio.vue';
import StatRadar from '../src/components/StatRadar.vue';
import StatsCalculator from '../src/components/StatsCalculator.vue';
import TrainerNotes from '../src/components/TrainerNotes.vue';
import { resetPartyStore, trainerNoteOf } from '../src/party-store.js';
import { resetTelemetry, setActiveSpecimenTypes } from '../src/telemetry.js';
import { describeClips, loadStudio } from '../src/three-studio.js';
import { mountApp, mountWithClient, waitFor } from './helpers/app.js';
import { mountVapor, type VaporWrapper } from './helpers/vapor-mount.js';

const pikachu = {
  hp: 35,
  attack: 55,
  defense: 40,
  'special-attack': 50,
  'special-defense': 50,
  speed: 90,
};

function api() {
  const context = createContext();
  const schema = createSchema(context);
  const transport: TransportFn = async (request) => {
    const { data, errors } = await graphql({
      schema,
      source: request.query,
      variableValues: request.variables,
    });
    if (errors) throw errors[0];
    return { data: data ?? null };
  };
  return { context, transport };
}

function button(wrapper: VaporWrapper, label: string, scope = '') {
  const node = wrapper.findAll(scope + ' button').find((candidate) => candidate.text() === label);
  if (!node) throw new Error('Button missing: ' + label);
  return node;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetPartyStore();
  resetTelemetry();
});

describe('Biometrics', () => {
  it('plots the six values on four hexagons and exposes keyboard and pointer selection', ({
    onTestFinished,
  }) => {
    const radar = mountVapor(StatRadar, { props: { stats: pikachu, interactive: true } });
    onTestFinished(() => radar.unmount());
    expect(radar.find('svg').attributes('viewBox')).toBe('0 0 256 256');
    expect(radar.findAll('.grid polygon')).toHaveLength(4);
    expect(radar.findAll('.node')).toHaveLength(6);
    expect(Number(radar.find('.node').attributes('cy'))).toBeCloseTo(128 - (88 * 35) / 255);
    radar
      .find('[aria-label="speed 90"]')
      .element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    radar.find('[aria-label="hp 35"]').element.dispatchEvent(new Event('pointerenter'));
    expect(radar.emitted('select')).toEqual([['speed'], ['hp']]);
  });

  it('keeps base values stable while recalculating ranges and clamped IV, EV and nature', async ({
    onTestFinished,
  }) => {
    const view = mountVapor(StatsCalculator, {
      props: { stats: pikachu, rank: 550, percentile: 46 },
    });
    onTestFinished(() => view.unmount());
    const profile = view.find('.profile').attributes('points');
    await view.find('[aria-label="speed 90"]').trigger('click');
    expect(view.find('.reading').text()).toContain('85–156');
    expect(view.find('tbody.selected').text()).toContain('Spe');
    await button(view, 'Lv. 100').trigger('click');
    expect(view.find('.reading').text()).toContain('166–306');
    expect(view.find('.profile').attributes('points')).toBe(profile);
    await view.find('[aria-label="Calculate speed"]').trigger('click');
    await view.find('[max="31"]').setValue('-1');
    await view.find('[max="252"]').setValue('999');
    await view.find('select').setValue('1.1');
    expect(view.find('output').text()).toBe('Spe 272');
    await view.find('[max="31"]').setValue('31');
    expect(view.find('output').text()).toBe('Spe 306');
    await view.find('[aria-label="Calculate hp"]').trigger('click');
    expect(view.find('select').attributes('disabled')).toBeDefined();
    expect(view.find('footer').text()).toContain('BST 320');
    expect(view.find('footer').text()).toContain('#550');
    expect(view.find('footer').text()).toContain('Percentile 46');
  });

  it('holds Shedinja at one HP at either level even with full training', async ({
    onTestFinished,
  }) => {
    const view = mountVapor(StatsCalculator, { props: { stats: { hp: 1 } } });
    onTestFinished(() => view.unmount());
    await view.find('[aria-label="Calculate hp"]').trigger('click');
    await view.find('[max="252"]').setValue('252');
    expect(view.find('.reading').text()).toContain('1–1');
    await button(view, 'Lv. 100').trigger('click');
    expect(view.find('output').text()).toBe('HP 1');
    expect(view.find('.reading').text()).toContain('1–1');
  });
});

describe('Species dossier with the fixture schema', () => {
  it('uses the active fragment types for all 18 incoming damage calculations and shows the field guide', async ({
    onTestFinished,
  }) => {
    const app = await mountApp({ transport: api().transport, path: '/6' });
    onTestFinished(() => app.dispose());
    const view = app.wrapper;
    await waitFor(() => view.findAll('.matrix button').length === 18, app.client);
    expect(view.find('.stage').attributes('data-type')).toBe('fire');
    expect(view.find('.brief .total').text()).toContain('534');
    expect(view.find('.matrix [data-type="rock"]').text()).toContain('4×');
    expect(view.find('#defense footer').text()).toMatch(
      /rock against fire 2× · flying 2× · Total 4×/i,
    );
    await view.find('.matrix [data-type="ground"]').trigger('click');
    expect(view.find('#defense footer').text()).toContain('Total 0×');
    expect(view.find('#defense a').attributes('href')).toBe(
      '/types?attack=ground&type=fire&type2=flying',
    );
    expect(view.find('.guide').text()).toContain('Solar Power');
    expect(view.find('.guide').text()).toContain('Hidden');
    expect(view.find('.guide a').attributes('href')).toContain('/abilities?ability=blaze');
    expect(view.find('.guide .ratio').text()).toContain('87.5%');
    expect(view.find('.dimensions dl').text()).toContain('90.5 kg');
    await view.find('[aria-label="Pokédex entry version"]').setValue('0');
    await button(view, 'Read entry ↗').trigger('click');
    expect(view.find('.sheet-content').text()).toBe(
      view.find('[data-testid="flavor-text"]').text(),
    );
  });

  it('keeps eight sibling branches under Eevee and lights only the path in focus', async ({
    onTestFinished,
  }) => {
    const app = await mountApp({ transport: api().transport, path: '/133' });
    onTestFinished(() => app.dispose());
    const view = app.wrapper;
    await waitFor(() => view.findAll('.family a').length === 9, app.client);
    expect(view.findAll('.family a').map((link) => link.attributes('href'))).toEqual([
      '/133',
      '/134',
      '/135',
      '/136',
      '/196',
      '/197',
      '/470',
      '/471',
      '/700',
    ]);
    expect(view.findAll('.wiring path')).toHaveLength(8);
    const conditions = view.findAll('.family .condition').map((node) => node.text());
    expect(conditions).toContain('Use Water Stone');
    expect(conditions).toContain('High Friendship (Day)');
    await view.find('.family [href="/196"]').trigger('focusin');
    expect(view.findAll('.wiring .pulse')).toHaveLength(1);
    expect(view.findAll('.branch.lit a').map((link) => link.attributes('href'))).toEqual([
      '/133',
      '/196',
    ]);
    await button(view, 'Use Water Stone').trigger('click');
    expect(view.find('.sheet-content').text()).toBe('Use Water Stone');
  });

  it('keeps both of Nincada’s actual conditions and the two ancestors of Venusaur', async ({
    onTestFinished,
  }) => {
    const app = await mountApp({ transport: api().transport, path: '/290' });
    onTestFinished(() => app.dispose());
    const view = app.wrapper;
    await waitFor(() => view.findAll('.family a').length === 3, app.client);
    expect(view.findAll('.condition').map((node) => node.text())).toEqual([
      'Lv. 20',
      'Lv. 20 (Empty party slot + Poké Ball)',
    ]);
    await app.router.push('/1');
    await waitFor(() => view.find('.family [href="/3"]').exists(), app.client);
    await view.find('.family [href="/3"]').trigger('focusin');
    expect(view.findAll('.branch.lit')).toHaveLength(3);
    expect(view.findAll('.wiring .pulse')).toHaveLength(2);
    expect(view.findAll('.condition').map((node) => node.text())).toEqual(['Lv. 16', 'Lv. 32']);
  });

  it('pages and sorts the learnset, filters by class, method, type and name, and expands STAB detail', async ({
    onTestFinished,
  }) => {
    const app = await mountApp({ transport: api().transport, path: '/6?gen=9' });
    onTestFinished(() => app.dispose());
    const view = app.wrapper;
    const rows = () => view.findAll('.learnset tbody');
    await waitFor(() => rows().length === 12, app.client);
    expect(view.findAll('.move-generations button')).toHaveLength(9);
    const first = rows()[0]!.text();
    await view.find('[aria-label="Next page"]').trigger('click');
    expect(rows()[0]!.text()).not.toBe(first);
    await view.find('[aria-label="First page"]').trigger('click');
    expect(rows()[0]!.text()).toBe(first);
    await button(view, 'All', '.pages').trigger('click');
    expect(rows().length).toBeGreaterThan(12);
    await button(view, 'Power', '.learnset').trigger('click');
    await button(view, 'Power ↑', '.learnset').trigger('click');
    const power = rows().map((row) => row.find('td:nth-child(5)').text());
    const known = power.filter((value) => value !== '—').map(Number);
    expect(known).toEqual(known.toSorted((a, b) => b - a));
    expect(power.at(-1)).toBe('—');
    await button(view, 'Special', '.filters').trigger('click');
    await button(view, 'TM/Machine', '.methods').trigger('click');
    await view.find('[aria-label="Move type"]').setValue('fire');
    await view.find('[aria-label="Search learnset"]').setValue('FIRE BLAST');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.find('.stab').text()).toContain('STAB');
    expect(rows()[0]!.find('.class-icon svg').exists()).toBe(true);
    await rows()[0]!.find('button').trigger('click');
    expect(view.find('td.effect').text()).toContain('Target');
    expect(view.find('td.effect a').attributes('href')).toBe('/moves?move=fire-blast');
    await view.find('td.effect a').trigger('click');
    await waitFor(() => app.router.currentRoute.value.path === '/moves', app.client);
    app.router.back();
    await waitFor(
      () => app.router.currentRoute.value.path === '/6' && view.find('td.effect').exists(),
      app.client,
    );
    expect(app.router.currentRoute.value.query['gen']).toBe('9');
    expect(view.find('[aria-label="Search learnset"]').element).toHaveProperty(
      'value',
      'FIRE BLAST',
    );
    expect(view.find('td.effect a').attributes('href')).toBe('/moves?move=fire-blast');
    await button(view, 'Reset', '.learnset').trigger('click');
    expect(rows()).toHaveLength(12);
    await button(view, 'Status', '.filters').trigger('click');
    expect(rows().length).toBeGreaterThan(0);
    expect(view.find('.learnset .stab').exists()).toBe(false);
    await view.find('[data-testid="species-gen-1"]').trigger('click');
    await waitFor(() => app.router.currentRoute.value.query['gen'] === '1', app.client);
    expect(view.find('[data-testid="move-counter"]').text()).toMatch(/^1 \/ \d+$/);
  });
});

describe('Trainer field notes', () => {
  it('persists a draft immediately, saves only on request and confirms clearing', async ({
    onTestFinished,
  }) => {
    const { context, transport } = api();
    const panel = mountWithClient(TrainerNotes, {
      transport,
      props: { id: 25, note: 'Server note' },
    });
    onTestFinished(() => panel.dispose());
    const view = panel.wrapper;
    await view.find('textarea').setValue('a'.repeat(1001));
    expect(view.text()).toContain('1000 / 1000');
    expect(trainerNoteOf(25)).toHaveLength(1000);
    await view.find('textarea').setValue('Light Ball');
    expect(view.text()).toContain('Draft on device');
    expect(context.notes.size).toBe(0);
    expect(localStorage.getItem('flamme.pokedex.notes.v1')).toContain('Light Ball');
    await button(view, 'Save').trigger('click');
    await waitFor(() => view.text().includes('Synced'), panel.client);
    expect(context.notes.get(25)).toBe('Light Ball');
    await button(view, 'Clear').trigger('click');
    expect(trainerNoteOf(25)).toBe('Light Ball');
    await button(view, 'Clear note').trigger('click');
    await waitFor(() => view.text().includes('Synced'), panel.client);
    expect(context.notes.has(25)).toBe(false);
    expect(trainerNoteOf(25)).toBe('');
    expect(localStorage.getItem('flamme.pokedex.notes.v1')).toContain('"25":""');
  });

  it('never lets a late write acknowledge a newer draft or overwrite another species', async ({
    onTestFinished,
  }) => {
    const { context, transport } = api();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const panel = mountWithClient(TrainerNotes, {
      transport: async (request, signal) => {
        await gate;
        return transport(request, signal);
      },
      props: { id: 6, note: '' },
    });
    onTestFinished(() => panel.dispose());
    const view = panel.wrapper;
    await view.find('textarea').setValue('First');
    await button(view, 'Save').trigger('click');
    await view.find('textarea').setValue('Second');
    release();
    await waitFor(() => !button(view, 'Save').element.hasAttribute('disabled'), panel.client);
    expect(context.notes.get(6)).toBe('First');
    expect(trainerNoteOf(6)).toBe('Second');
    expect(trainerNoteOf(25)).toBe('');
    expect(view.text()).toContain('Draft on device');
  });

  it('keeps the draft through a parked write and retries it', async ({ onTestFinished }) => {
    const { context, transport } = api();
    let refused = true;
    const panel = mountWithClient(TrainerNotes, {
      transport: (request, signal) => {
        if (refused) throw new HttpError('Invalid', 400, 'refused');
        return transport(request, signal);
      },
      props: { id: 6, note: '' },
    });
    onTestFinished(() => panel.dispose());
    const view = panel.wrapper;
    await view.find('textarea').setValue('Retry me');
    await button(view, 'Save').trigger('click');
    await waitFor(() => view.text().includes('Save failed'), panel.client);
    expect(trainerNoteOf(6)).toBe('Retry me');
    refused = false;
    await button(view, 'Retry').trigger('click');
    await waitFor(() => context.notes.get(6) === 'Retry me', panel.client);
    expect(view.find('[role="status"]').text()).toBe('Synced');
  });

  it('queues offline, survives a reload and reconciles one saved note on reconnect', async ({
    onTestFinished,
  }) => {
    const { context, transport } = api();
    const adapter = memoryAdapter();
    let online = true;
    const open = () =>
      mountApp({ transport, adapter, restore: true, online: () => online, path: '/25' });
    const first = await open();
    await waitFor(() => first.wrapper.find('.notes textarea').exists(), first.client);
    online = false;
    window.dispatchEvent(new Event('offline'));
    await first.wrapper.find('.notes textarea').setValue('Keep me');
    await button(first.wrapper, 'Save', '.notes').trigger('click');
    await waitFor(
      () => first.wrapper.find('.notes [role="status"]').text() === 'Queued',
      first.client,
    );
    await first.local.persist();
    first.dispose();
    const second = await open();
    onTestFinished(() => second.dispose());
    await waitFor(
      () => second.wrapper.find('.notes [role="status"]').text() === 'Queued',
      second.client,
    );
    expect(second.wrapper.find('.notes textarea').element).toHaveProperty('value', 'Keep me');
    expect(context.writes).toBe(0);
    online = true;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => second.local.queue.length === 0, second.client);
    expect(context.notes.get(25)).toBe('Keep me');
    expect(context.writes).toBe(1);
    expect(second.wrapper.find('.notes [role="status"]').text()).toBe('Synced');
  });

  it('labels unsaved storage writes as session only', async ({ onTestFinished }) => {
    const panel = mountWithClient(TrainerNotes, {
      transport: api().transport,
      props: { id: 6, note: '' },
    });
    onTestFinished(() => panel.dispose());
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Full');
    });
    await panel.wrapper.find('textarea').setValue('Only here');
    expect(panel.wrapper.text()).toContain('Session only');
    expect(trainerNoteOf(6)).toBe('Only here');
  });
});

describe('Media fallbacks', () => {
  it('keeps a readable foil plate without HTML-in-Canvas and offers the local sprite on export failure', async ({
    onTestFinished,
  }) => {
    vi.stubGlobal('CanvasRenderingContext2D', undefined);
    vi.stubGlobal(
      'Image',
      class {
        decode() {
          return Promise.reject(new Error('No image'));
        }
      },
    );
    setActiveSpecimenTypes('Electric');
    const view = mountVapor(HoloSpecimenCard, {
      props: {
        species: { id: 25, name: 'Pikachu', base_stats: pikachu, baseStatTotal: 320 },
        image: 'https://example.invalid/art.png',
        local: '/sprites/25.png',
        shiny: true,
        reduced: false,
      },
    });
    onTestFinished(() => view.unmount());
    expect(view.find('article.foil').text()).toContain('Pikachu');
    expect(view.find('[role="img"]').attributes('aria-label')).toContain('Shiny Pikachu');
    expect(view.find('.values').text()).toContain('Spe90');
    await button(view, 'Foil').trigger('click');
    expect(view.find('article').classes()).not.toContain('foil');
    await button(view, 'Enlarge').trigger('click');
    expect(view.find('[data-holo-enlarged] img').exists()).toBe(true);
    await view.find('.sheet button').trigger('click');
    await button(view, 'Export PNG').trigger('click');
    await flushPromises();
    await button(view, 'Use local sprite').trigger('click');
    await flushPromises();
    expect(view.find('[role="alert"]').text()).toContain('PNG export unavailable');
  });

  it('uses native audio without an analyser and recovers from an offline cry', async ({
    onTestFinished,
  }) => {
    vi.stubGlobal('AudioContext', undefined);
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const view = mountVapor(CryOscilloscope, { props: { latest: '/new.ogg', legacy: '/old.ogg' } });
    onTestFinished(() => view.unmount());
    expect(play).not.toHaveBeenCalled();
    await view.find('[aria-label="Play cry"]').trigger('click');
    await flushPromises();
    expect(view.find('[role="alert"]').text()).toBe('Cry unavailable');
    await view.find('[aria-label="Legacy cry"]').trigger('click');
    await view.find('[aria-label="Play cry"]').trigger('click');
    expect(view.find('audio').attributes('src')).toBe('/old.ogg');
    expect(view.find('audio').attributes('controls')).toBeDefined();
    await view.find('[aria-label="Stop cry"]').trigger('click');
    expect(pause).toHaveBeenCalled();
    expect(view.find('audio').attributes('src')).toBeUndefined();
  });

  it('keeps the poster available without WebGL and limits the form picker to the manifest', async ({
    onTestFinished,
  }) => {
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    const fetch = vi.fn<() => void>();
    vi.stubGlobal('fetch', fetch);
    const view = mountVapor(Specimen3DStudio, {
      props: {
        models: [
          { form: 'regular', label: 'Regular', url: '/6.glb' },
          { form: 'x', label: 'Mega X', url: '/x.glb' },
        ],
        active: true,
        reduced: false,
      },
    });
    onTestFinished(() => view.unmount());
    await flushPromises();
    expect(view.find('[role="alert"]').text()).toContain('WebGL 2 unavailable');
    expect(view.findAll('option').map((option) => option.text())).toEqual(['Regular', 'Mega X']);
    await button(view, 'Retry').trigger('click');
    expect(view.find('canvas').exists()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});
const gpu = vi.hoisted(() => ({
  render: vi.fn<(scene: Scene, camera: PerspectiveCamera) => void>((scene) =>
    scene.updateMatrixWorld(),
  ),
  dispose: vi.fn<() => void>(),
  forceContextLoss: vi.fn<() => void>(),
  setPixelRatio: vi.fn<(ratio: number) => void>(),
  setSize: vi.fn<(width: number, height: number, css: boolean) => void>(),
}));

vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof Three>();
  return {
    ...three,
    WebGLRenderer: class {
      render = gpu.render;
      dispose = gpu.dispose;
      forceContextLoss = gpu.forceContextLoss;
      setPixelRatio = gpu.setPixelRatio;
      setSize = gpu.setSize;
    },
  };
});

function frames() {
  let next = 0;
  const pending = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
  return {
    pending,
    tick(time: number) {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) callback(time);
    },
  };
}

async function modelFixture(clips: readonly string[] = []) {
  const model = await new GLTFLoader().parseAsync(
    JSON.stringify({ asset: { version: '2.0' }, scenes: [{}], scene: 0 }),
    '',
  );
  const texture = new Texture();
  const material = new MeshBasicMaterial({ map: texture });
  const mesh = new Mesh(new BoxGeometry(4, 8, 2), material);
  mesh.name = 'Body';
  mesh.position.set(1, 7, 2);
  model.scene.add(mesh);
  model.animations = clips.map(
    (name) =>
      new AnimationClip(name, 0.1, [new NumberKeyframeTrack('Body.position[x]', [0, 0.1], [1, 2])]),
  );
  return { model, mesh, texture, material };
}

describe('3D studio', () => {
  it('retains unknown clips and disambiguates aliases instead of inventing tracks', () => {
    expect(
      describeClips(['Wait', 'Idle1', 'impact', 'dash', 'walk', 'leap', 'KO', 'Squint', '']).map(
        (clip) => clip.label,
      ),
    ).toEqual(['Idle', 'Idle 2', 'Fight', 'Run', 'Walk', 'Jump', 'KO', 'Squint', 'Clip 9']);
    expect(describeClips([])).toEqual([]);
  });

  it('normalizes real geometry, fits and rotates the view, plays actual animation actions and disposes GPU resources', async () => {
    const { model, mesh, material, texture } = await modelFixture([
      'Jump',
      'Idle',
      'Attack',
      'faint',
      'walk',
    ]);
    const draco = vi.spyOn(DRACOLoader.prototype, 'setDecoderPath');
    const release = vi.spyOn(DRACOLoader.prototype, 'dispose');
    const releaseTexture = vi.spyOn(texture, 'dispose');
    const releaseGeometry = vi.spyOn(mesh.geometry, 'dispose');
    const releaseMaterial = vi.spyOn(material, 'dispose');
    vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockResolvedValue(model);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new ArrayBuffer(1))),
    );
    const disconnect = vi.fn<() => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn<() => void>();
        disconnect = disconnect;
      },
    );
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 480 }, clientHeight: { value: 360 } });
    vi.stubGlobal('devicePixelRatio', 3);
    const controller = new AbortController();
    const events = {
      action: vi.fn<(index: number, playing: boolean, held: boolean) => void>(),
      slow: vi.fn<() => void>(),
    };
    const clock = frames();
    const studio = await loadStudio(canvas, '/6.glb', controller.signal, events);
    expect(draco).toHaveBeenCalledWith('/draco/');
    expect(release).toHaveBeenCalledOnce();
    expect(studio.selected).toBe(1);
    expect(gpu.setPixelRatio).toHaveBeenCalledWith(1.5);
    expect(gpu.setSize).toHaveBeenCalledWith(480, 360, false);
    expect(clock.pending.size).toBe(0);
    studio.suspend(true, false);
    const [scene, camera] = gpu.render.mock.calls.at(-1)!;
    expect(scene.getObjectByName('Body')).toBe(mesh);
    const box = new Box3().setFromObject(model.scene, true);
    expect(box.min.y).toBeCloseTo(0);
    expect(box.getSize(new Vector3()).y).toBeCloseTo(2);
    expect(box.getCenter(new Vector3()).toArray()).toEqual([0, 1, 0]);
    expect(camera.fov).toBe(30);
    expect(camera.aspect).toBeCloseTo(4 / 3);
    const position = camera.position.clone();
    studio.view('ArrowLeft');
    expect(camera.position.x).not.toEqual(position.x);
    studio.view('ArrowRight');
    studio.view('ArrowUp');
    expect(camera.position.y).not.toEqual(position.y);
    studio.view('ArrowDown');
    const center = new Vector3(0, 1, 0);
    studio.view('+');
    expect(camera.position.distanceTo(center)).toBeCloseTo(0.9 * position.distanceTo(center));
    studio.view('-');
    studio.view('Home');
    expect(camera.position.distanceTo(position)).toBeCloseTo(0);
    studio.expand(true);
    expect(canvas.style.touchAction).toBe('none');
    studio.expand(false);
    expect(canvas.style.touchAction).toBe('pan-y pinch-zoom');
    studio.lighting('Hologram', false);
    expect(mesh.material.opacity).toBeCloseTo(0.28);
    expect(mesh.children[0]).toMatchObject({ visible: true, material: { wireframe: true } });
    studio.lighting('Lab', true);
    expect(mesh.material).toBe(material);
    expect(mesh.children[0]!.visible).toBe(true);
    studio.lighting('Daylight', false);
    expect(mesh.children[0]!.visible).toBe(false);
    studio.select(1);
    studio.select(0);
    const now = performance.now();
    clock.tick(now + 60);
    clock.tick(now + 120);
    expect(events.action).toHaveBeenLastCalledWith(1, true, false);
    studio.speed(1.5);
    studio.select(3);
    clock.tick(now + 200);
    expect(events.action).toHaveBeenLastCalledWith(3, false, true);
    studio.toggle();
    expect(events.action).toHaveBeenLastCalledWith(3, true, false);
    studio.suspend(true, true);
    expect(clock.pending.size).toBe(0);
    expect(events.action).toHaveBeenLastCalledWith(3, false, false);
    studio.select(4, false);
    studio.toggle();
    expect(clock.pending.size).toBe(1);
    clock.tick(now + 300);
    expect(events.action).toHaveBeenLastCalledWith(4, true, false);
    studio.suspend(false, false);
    expect(clock.pending.size).toBe(0);
    studio.suspend(true, false);
    controller.abort();
    expect(clock.pending.size).toBe(0);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(releaseTexture).toHaveBeenCalledOnce();
    expect(releaseGeometry).toHaveBeenCalledOnce();
    expect(releaseMaterial).toHaveBeenCalledOnce();
    expect(gpu.dispose).toHaveBeenCalledOnce();
    expect(gpu.forceContextLoss).toHaveBeenCalledOnce();
  });

  it('rejects missing downloads, empty geometry, cancelled loads and stale decoder results', async () => {
    const canvas = document.createElement('canvas');
    const events = {
      action: vi.fn<(index: number, playing: boolean, held: boolean) => void>(),
      slow: vi.fn<() => void>(),
    };
    const controller = new AbortController();
    const start = () => loadStudio(canvas, '/missing.glb', controller.signal, events);
    const fetch = vi.fn<() => Promise<Response>>(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await expect(start()).rejects.toThrow('Model download failed');
    fetch.mockImplementation(async () => new Response(new ArrayBuffer(1)));
    const { model, mesh } = await modelFixture();
    model.scene.remove(mesh);
    const parse = vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockResolvedValue(model);
    await expect(start()).rejects.toThrow('No model geometry');
    model.scene.add(mesh);
    const dispose = vi.spyOn(mesh.geometry, 'dispose');
    parse.mockImplementation(async () => {
      controller.abort();
      return model;
    });
    await expect(start()).rejects.toMatchObject({ name: 'AbortError' });
    expect(dispose).toHaveBeenCalledOnce();
    await expect(start()).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe('Stored dossiers on a fresh page load', () => {
  it('restores valid species drafts and party slots, including explicit clears', async () => {
    localStorage.setItem(
      'flamme.pokedex.notes.v1',
      JSON.stringify({ 6: '', 25: 'Lead', 0: 'x', 7: 2, invalid: 'y' }),
    );
    localStorage.setItem(
      'flamme.pokedex.party.v1',
      JSON.stringify([6, 6, 0, 1.5, 'x', 25, 1, 2, 3, 4, 5]),
    );
    vi.resetModules();
    const { usePartyStore } = await import('../src/party-store.js');
    const loaded = usePartyStore();
    expect(loaded.notesById.value).toEqual({ 6: '', 25: 'Lead' });
    expect(loaded.partyIds.value).toEqual([6, 25, 1, 2, 3, 4]);
  });

  it.each([
    ['[]', '{}'],
    ['null', 'null'],
    ['invalid', 'invalid'],
  ])('ignores corrupt or malformed drafts %s and party data %s', async (notes, party) => {
    localStorage.setItem('flamme.pokedex.notes.v1', notes);
    localStorage.setItem('flamme.pokedex.party.v1', party);
    vi.resetModules();
    const { usePartyStore } = await import('../src/party-store.js');
    const loaded = usePartyStore();
    expect(loaded.notesById.value).toEqual({});
    expect(loaded.partyIds.value).toEqual([]);
  });
});
