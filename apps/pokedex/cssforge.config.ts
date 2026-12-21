/**
 * Pokédex OS design tokens generated at build time by `@hebilicious/cssforge` +
 * `@hebilicious/cssforge-unplugin/vite` into `virtual:cssforge.css`.
 *
 * Defines two physical hardware finishes — Light (`crimson`, Crimson Field OS) and Dark
 * (`obsidian`, Rotom Obsidian) — plus all 18 WCAG-AA type-aura palettes.
 */
import { defineConfig } from '@hebilicious/cssforge';

const TYPE_SWATCHES = {
  normal: { color: '#d6d4c8', deep: '#42423a' },
  fire: { color: '#ff925e', deep: '#80270b' },
  water: { color: '#73bbff', deep: '#104376' },
  electric: { color: '#ffdb43', deep: '#604500' },
  grass: { color: '#8ddd77', deep: '#1f541b' },
  ice: { color: '#78ebec', deep: '#004e53' },
  fighting: { color: '#ff8179', deep: '#7d212c' },
  poison: { color: '#d598f5', deep: '#632078' },
  ground: { color: '#eab872', deep: '#683b0d' },
  flying: { color: '#adbcff', deep: '#303d81' },
  psychic: { color: '#ff8eba', deep: '#811742' },
  bug: { color: '#c5dd58', deep: '#3f5100' },
  rock: { color: '#d5bf92', deep: '#544224' },
  ghost: { color: '#ae9bf2', deep: '#4b2b7b' },
  dragon: { color: '#928cff', deep: '#342997' },
  dark: { color: '#bda8a1', deep: '#493439' },
  steel: { color: '#a9ccd9', deep: '#234955' },
  fairy: { color: '#ffb3e2', deep: '#73205f' },
} as const;

const typeThemes = Object.fromEntries(
  Object.entries(TYPE_SWATCHES).map(([name, swatch]) => [
    `type_${name}`,
    {
      value: {
        tokens: {
          value: {
            'type-color': swatch.color,
            'type-deep': swatch.deep,
          },
          settings: { variantNameOnly: true },
        },
      },
      settings: { selector: `[data-type='${name}']` },
    },
  ]),
);

const secondaryThemes = Object.fromEntries(
  Object.entries(TYPE_SWATCHES).map(([name, { color }]) => [
    `secondary_${name}`,
    {
      value: {
        tokens: {
          value: { 'secondary-color': color },
          settings: { variantNameOnly: true },
        },
      },
      settings: { selector: `[data-secondary-type='${name}']` },
    },
  ]),
);

export default defineConfig({
  colors: {
    palette: {
      value: {
        crimson: {
          value: {
            deck: { hex: '#eeefe9' },
            panel: { hex: '#fffef8' },
            inset: { hex: '#e2e5de' },
            ink: { hex: '#15202a' },
            muted: { hex: '#455361' },
            rule: { hex: '#6c797b' },
            housing: { hex: '#b31434' },
            onHousing: { hex: '#ffffff' },
            edge: { hex: '#ff5259' },
            rail: { hex: '#121d29' },
            onRail: { hex: '#f5fafc' },
            railMuted: { hex: '#adbcc8' },
            key: { hex: '#b31434' },
            onKey: { hex: '#ffffff' },
            focus: { hex: '#0347b9' },
            contact: { hex: '#73e9ff' },
          },
        },
        obsidian: {
          value: {
            deck: { hex: '#090b11' },
            panel: { hex: '#121520' },
            inset: { hex: '#191e2c' },
            ink: { hex: '#f6f8fc' },
            muted: { hex: '#9da8be' },
            rule: { hex: '#4b556b' },
            housing: { hex: '#0d0f16' },
            onHousing: { hex: '#f6f8fc' },
            edge: { hex: '#ff4d63' },
            rail: { hex: '#07090e' },
            onRail: { hex: '#f5fafc' },
            railMuted: { hex: '#adbcc8' },
            key: { hex: '#ff5768' },
            onKey: { hex: '#0d090c' },
            focus: { hex: '#91edff' },
            contact: { hex: '#67e8f9' },
          },
        },
        signal: {
          value: {
            chipInk: { hex: '#101720' },
            lensCore: { hex: '#0457b5' },
            lensGlint: { hex: '#90faff' },
            offline: { hex: '#ff8582' },
            queued: { hex: '#ffd464' },
            synced: { hex: '#72e7a0' },
            statLow: { hex: '#ff8582' },
            statFair: { hex: '#ffb15e' },
            statAverage: { hex: '#ffdb43' },
            statGood: { hex: '#8ddd77' },
            statHigh: { hex: '#78ebec' },
            statElite: { hex: '#c0a4ff' },
          },
        },
      },
    },
    theme: {
      light: {
        value: {
          tokens: {
            value: {
              deck: 'var(--deckColor)',
              panel: 'var(--panelColor)',
              inset: 'var(--insetColor)',
              ink: 'var(--inkColor)',
              muted: 'var(--mutedColor)',
              rule: 'var(--ruleColor)',
              housing: 'var(--housingColor)',
              'on-housing': 'var(--onHousingColor)',
              edge: 'var(--edgeColor)',
              rail: 'var(--railColor)',
              'on-rail': 'var(--onRailColor)',
              'rail-muted': 'var(--railMutedColor)',
              key: 'var(--keyColor)',
              'on-key': 'var(--onKeyColor)',
              focus: 'var(--focusColor)',
              contact: 'var(--contactColor)',
              'chip-ink': 'var(--chipInkColor)',
              'lens-core': 'var(--lensCoreColor)',
              'lens-glint': 'var(--lensGlintColor)',
              offline: 'var(--offlineColor)',
              queued: 'var(--queuedColor)',
              synced: 'var(--syncedColor)',
              'stat-low': 'var(--statLowColor)',
              'stat-fair': 'var(--statFairColor)',
              'stat-average': 'var(--statAverageColor)',
              'stat-good': 'var(--statGoodColor)',
              'stat-high': 'var(--statHighColor)',
              'stat-elite': 'var(--statEliteColor)',
              'aura-strength': '48%',
              'foil-strength': '0.24',
            },
            variables: {
              deckColor: 'palette.crimson.deck',
              panelColor: 'palette.crimson.panel',
              insetColor: 'palette.crimson.inset',
              inkColor: 'palette.crimson.ink',
              mutedColor: 'palette.crimson.muted',
              ruleColor: 'palette.crimson.rule',
              housingColor: 'palette.crimson.housing',
              onHousingColor: 'palette.crimson.onHousing',
              edgeColor: 'palette.crimson.edge',
              railColor: 'palette.crimson.rail',
              onRailColor: 'palette.crimson.onRail',
              railMutedColor: 'palette.crimson.railMuted',
              keyColor: 'palette.crimson.key',
              onKeyColor: 'palette.crimson.onKey',
              focusColor: 'palette.crimson.focus',
              contactColor: 'palette.crimson.contact',
              chipInkColor: 'palette.signal.chipInk',
              lensCoreColor: 'palette.signal.lensCore',
              lensGlintColor: 'palette.signal.lensGlint',
              offlineColor: 'palette.signal.offline',
              queuedColor: 'palette.signal.queued',
              syncedColor: 'palette.signal.synced',
              statLowColor: 'palette.signal.statLow',
              statFairColor: 'palette.signal.statFair',
              statAverageColor: 'palette.signal.statAverage',
              statGoodColor: 'palette.signal.statGood',
              statHighColor: 'palette.signal.statHigh',
              statEliteColor: 'palette.signal.statElite',
            },
            settings: { variantNameOnly: true },
          },
        },
        settings: { selector: ":root, :root[data-theme='crimson'], [data-finish='crimson']" },
      },
      dark: {
        value: {
          tokens: {
            value: {
              deck: 'var(--deckColor)',
              panel: 'var(--panelColor)',
              inset: 'var(--insetColor)',
              ink: 'var(--inkColor)',
              muted: 'var(--mutedColor)',
              rule: 'var(--ruleColor)',
              housing: 'var(--housingColor)',
              'on-housing': 'var(--onHousingColor)',
              edge: 'var(--edgeColor)',
              rail: 'var(--railColor)',
              'on-rail': 'var(--onRailColor)',
              'rail-muted': 'var(--railMutedColor)',
              key: 'var(--keyColor)',
              'on-key': 'var(--onKeyColor)',
              focus: 'var(--focusColor)',
              contact: 'var(--contactColor)',
              'aura-strength': '36%',
              'crown-rim': '#e5384f',
              'shell-highlight': '#131622',
              'foil-strength': '0.3',
            },
            variables: {
              deckColor: 'palette.obsidian.deck',
              panelColor: 'palette.obsidian.panel',
              insetColor: 'palette.obsidian.inset',
              inkColor: 'palette.obsidian.ink',
              mutedColor: 'palette.obsidian.muted',
              ruleColor: 'palette.obsidian.rule',
              housingColor: 'palette.obsidian.housing',
              onHousingColor: 'palette.obsidian.onHousing',
              edgeColor: 'palette.obsidian.edge',
              railColor: 'palette.obsidian.rail',
              onRailColor: 'palette.obsidian.onRail',
              railMutedColor: 'palette.obsidian.railMuted',
              keyColor: 'palette.obsidian.key',
              onKeyColor: 'palette.obsidian.onKey',
              focusColor: 'palette.obsidian.focus',
              contactColor: 'palette.obsidian.contact',
            },
            settings: { variantNameOnly: true },
          },
        },
        settings: { selector: ":root[data-theme='obsidian'], [data-finish='obsidian']" },
      },
      ...typeThemes,
      ...secondaryThemes,
    },
  },
});
