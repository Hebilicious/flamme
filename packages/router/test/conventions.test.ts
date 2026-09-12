/**
 * The filesystem routing conventions (REQ-1): file pattern -> route path, params and name.
 *
 * These are the pure string rules the generator is built on, so they are asserted directly, file
 * name by file name, and then end to end through the planner in `routes-plan.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import {
  canonicalName,
  isLayoutFile,
  isNotFoundFile,
  isPageFile,
  nameOfPage,
  parseSegment,
  pathOfPage,
  segmentPattern,
} from '../src/conventions.js';

/** The route path and param names of one page file, plus its route name. */
function page(path: string): {
  readonly path: string;
  readonly params: readonly string[];
  readonly name: string;
} {
  const at = path.lastIndexOf('/');
  const dir = at === -1 ? '' : path.slice(0, at);
  const file = at === -1 ? path : path.slice(at + 1);
  const segments = dir === '' ? [] : dir.split('/');
  const route = pathOfPage(segments, file);
  return {
    path: route.path,
    params: route.params.map((param) => param.name),
    name: nameOfPage(segments, file),
  };
}

describe('the file pattern conventions', () => {
  it('maps index.vue to its directory', () => {
    expect(page('index.vue')).toEqual({ path: '/', params: [], name: 'index' });
    expect(page('about/index.vue')).toEqual({ path: '/about', params: [], name: 'about' });
  });

  it('maps a static file to a static segment', () => {
    expect(page('about.vue')).toEqual({ path: '/about', params: [], name: 'about' });
  });

  it('maps [id].vue to a required param and [[id]].vue to an optional one', () => {
    expect(page('[id].vue')).toEqual({ path: '/:id', params: ['id'], name: '[id]' });
    expect(page('[[id]].vue')).toEqual({ path: '/:id?', params: ['id'], name: '[[id]]' });
  });

  it('accepts the vue-router :id spelling as an alias', () => {
    expect(parseSegment(':id')).toEqual({ name: 'id', optional: false, catchAll: false });
    expect(parseSegment(':id?')).toEqual({ name: 'id', optional: true, catchAll: false });
    expect(page(':id.vue')).toEqual({ path: '/:id', params: ['id'], name: '[id]' });
    expect(page(':id?.vue')).toEqual({ path: '/:id?', params: ['id'], name: '[[id]]' });
  });

  it('nests directories into nested paths, dynamic directories included', () => {
    expect(page('pokemon/index.vue').path).toBe('/pokemon');
    expect(page('pokemon/[id].vue').path).toBe('/pokemon/:id');
    expect(page('pokemon/[id]/moves.vue').path).toBe('/pokemon/:id/moves');
    expect(page('[region]/[id].vue')).toEqual({
      path: '/:region/:id',
      params: ['region', 'id'],
      name: '[region].[id]',
    });
  });

  it('gives the catch-all files the pathMatch param', () => {
    expect(isNotFoundFile('404.vue')).toBe(true);
    expect(isNotFoundFile('[...notFound].vue')).toBe(true);
    expect(page('404.vue')).toEqual({ path: '/', params: ['pathMatch'], name: 'not-found' });
    expect(page('[...notFound].vue')['path']).toBe('/');
    // nested: the catch-all sits under its directory, so it only matches there
    expect(page('shop/404.vue')['path']).toBe('/shop');
  });

  it('canonicalises both spellings to the bracketed one', () => {
    expect(canonicalName(':id')).toBe('[id]');
    expect(canonicalName(':id?')).toBe('[[id]]');
    expect(canonicalName('[id]')).toBe('[id]');
    expect(canonicalName('[...rest]')).toBe('[...rest]');
    expect(canonicalName('about')).toBe('about');
  });

  it('classifies layouts, pages and documents', () => {
    expect(isLayoutFile('+layout.vue')).toBe(true);
    expect(isLayoutFile('index.vue')).toBe(false);
    expect(isPageFile('index.vue')).toBe(true);
    expect(isPageFile('+layout.vue')).toBe(false);
    expect(isPageFile('+page.gql')).toBe(false);
    expect(isPageFile('notes.md')).toBe(false);
  });
});

describe('the segment spelling', () => {
  it('prints both optionality and catch-all', () => {
    expect(segmentPattern({ name: 'id', optional: false, catchAll: false })).toBe(':id');
    expect(segmentPattern({ name: 'id', optional: true, catchAll: false })).toBe(':id?');
    expect(segmentPattern({ name: 'rest', optional: false, catchAll: true })).toBe(':rest(.*)*');
  });

  it('rejects a name with no parameter in it', () => {
    expect(parseSegment('[]')).toBeUndefined();
    expect(parseSegment(':')).toBeUndefined();
    expect(page('about.vue').params).toEqual([]);
  });

  it('keeps a parameterised directory name dynamic', () => {
    const planned = pathOfPage(['[region]', 'city'], 'index.vue');
    expect(planned.path).toBe('/:region/city');
    expect(planned.params.map((param) => param.name)).toEqual(['region']);
  });
});
