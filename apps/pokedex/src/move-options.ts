import { TYPE_NAMES } from '../data/compact.js';

export const typeOptions = TYPE_NAMES.toSorted().map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
  swatch: 'var(--type-color)',
}));

export const moveTypes = [{ label: 'All types', value: '' }, ...typeOptions];
export const damageIcons = { Physical: 'physical', Special: 'special', Status: 'status' } as const;
