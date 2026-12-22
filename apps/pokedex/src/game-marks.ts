/** A silhouette and an inset cut, both on the same 24-unit grid. */
export const gameMarks: Readonly<Record<string, readonly [string, string, string]>> = {
  Red: [
    'red',
    'M12 2C10 9 3 10 3 15a9 7 0 0 0 18 0Q21 8 12 2Z',
    'M7 15q0-2 4-5l-1 5 4-1-2 4q-5 0-5-3Z',
  ],
  Blue: [
    'blue',
    'M12 2C10 6 3 10 3 15a9 7 0 0 0 18 0Q21 11 12 2Z',
    'M6 15q3-5 7-2 2 2 5 0-1 6-6 4-3-2-6-2Z',
  ],
  Yellow: ['gold', 'M14 1 3 14h7l-1 9 12-14h-8Z', 'm11 10-4 3h5l-1 4 5-6h-5Z'],
  Gold: ['gold', 'M2 18 7 6l15-4-3 7-6 2 4 1-4 5-6 1-4 4Z', 'M6 16 9 9l9-4Z'],
  Silver: ['silver', 'm22 18-5-12L2 2l3 7 6 2-4 1 4 5 6 1 4 4Z', 'm18 16-3-7-9-4Z'],
  Crystal: ['aqua', 'M12 1 20 8l-3 11-5 4-5-4L4 8Z', 'm12 4 3 5-3 10-3-10Z'],
  Ruby: ['ruby', 'M7 3h10l5 9-5 9H7l-5-9Z', 'm8 6 8 1-8 9-3-4Z'],
  Sapphire: ['blue', 'M12 2 22 7v10l-10 5-10-5V7Z', 'm5 9 7-4 5 3-12 6Z'],
  Emerald: ['green', 'M8 2h8l4 4v12l-4 4H8l-4-4V6Z', 'm7 7 2-2h7l-9 12Z'],
  FireRed: [
    'orange',
    'M11 1Q13 5 8 10L6 7C-3 21 14 26 20 18q3-6-2-10l-2 4q2-6-5-11Z',
    'M12 10q-7 8 0 10 6-1 0-10Z',
  ],
  LeafGreen: ['leaf', 'M21 2C19 5-2 2 5 17L2 21l2 1 4-4Q22 23 21 2Z', 'M7 15Q4 9 17 6Z'],
  Diamond: ['ice', 'm2 9 5-6h10l5 6-10 13Z', 'M5 9h14l-7 2 1 7-5-7Zm4-2 3-3 3 3Z'],
  Pearl: ['pearl', 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z', 'M6 13q-1-8 8-7l-4 3-1 5Z'],
  Platinum: ['silver', 'M12 1 22 7v10l-10 6-10-6V7Z', 'm12 4 6 4v6l-6 4-6-4V9Zm0 4-3 3 3 3 3-3Z'],
  HeartGold: ['gold', 'M12 21 3 12C-2 3 8 0 12 7c4-7 14-4 9 5Z', 'M5 10Q4 5 9 7l2 3-4-1 1 5Z'],
  SoulSilver: [
    'silver',
    'M15 2q-1 5-6 8L7 6C-5 24 21 28 21 13q0-7-6-11Z',
    'M15 8q-2 5-6 7 7 7 6-7Z',
  ],
  Black: ['coal', 'M12 2 22 8v8l-10 6-10-6V8Z', 'M5 9 12 5l7 4-7 4Z'],
  White: ['snow', 'M12 2 22 8v8l-10 6-10-6V8Z', 'm5 10 7 4 7-4v5l-7 4-7-4Z'],
  'Black 2': ['coal', 'M3 3h18v12l-6 6H3Z', 'M6 7h11v3H6Zm0 6h9l-3 3H6Z'],
  'White 2': ['snow', 'M3 9l6-6h12v18H3Z', 'M9 7 6 10h12V7ZM6 13h12v3H6Z'],
  X: ['blue', 'M2 3h6l4 5 4-5h6l-7 9 7 9h-6l-4-5-4 5H2l7-9Z', 'm12 9 3 3-3 3-3-3Z'],
  Y: ['ruby', 'M2 3h6l4 6 4-6h6l-7 11v7H9v-7Z', 'm12 8 3 3-3 3-3-3Z'],
  'Omega Ruby': ['ruby', 'M2 11a10 9 0 0 1 20 0l-4 6 3 4h-7l-2-4-2 4H3l3-4Z', 'm12 5 6 6-6 4-6-4Z'],
  'Alpha Sapphire': ['blue', 'M12 2 23 21h-7l-4-4-4 4H1Z', 'm12 7 5 8-5-2-5 2Z'],
  Sun: [
    'orange',
    'm12 1 3 5 6-3-3 6 5 3-5 3 3 6-6-3-3 5-3-5-6 3 3-6-5-3 5-3-3-6 6 3Z',
    'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  ],
  Moon: ['violet', 'M16 2C6 10 14 18 22 14 18 28-3 21 3 8Q7 1 16 2Z', 'm7 8 3 5-3 3-2-4Z'],
  'Ultra Sun': [
    'gold',
    'M12 1 15 7l7-1-4 6 4 6-7-1-3 6-3-6-7 1 4-6-4-6 7 1Z',
    'm12 5 4 7-4 7-4-7Z',
  ],
  'Ultra Moon': [
    'violet',
    'M13 2Q2 11 14 19l6-2C6 31-7 6 13 2Zm4 1 5 7-5 6-5-6Z',
    'm17 6 2 4-2 3-2-3Z',
  ],
  "Let's Go Pikachu": ['gold', 'M3 4h18v16H3L1 16V8Z', 'm13 5-7 8h5l-1 6 8-9h-6Z'],
  "Let's Go Eevee": ['brown', 'M3 4h18v16H3L1 16V8Z', 'M5 7q7 1 7 6 1-5 7-6l-2 7-5 4-5-4Z'],
  Sword: ['aqua', 'm3 18 4-4-3-3 3-2 2 2 8-9h5v5l-9 8 2 2-2 3-3-3-4 5Z', 'M11 12 19 4v3l-7 6Z'],
  Shield: ['pink', 'M12 2 22 6l-2 10-8 6-8-6L2 6Z', 'M12 5v13l-5-4-1-6Z'],
  'Brilliant Diamond': [
    'aqua',
    'M12 1 22 11 12 23 2 11Z',
    'M12 4q1 6 7 7-6 1-7 8-1-7-7-8 6-1 7-7Z',
  ],
  'Shining Pearl': [
    'pearl',
    'M21 12a9 9 0 1 1-9-9l6-2 1 4 4 1Z',
    'M16 2q1 5 6 6-5 1-6 6-1-5-6-6 5-1 6-6ZM5 13h4v4H5Z',
  ],
  'Legends: Arceus': ['teal', 'm12 1 4 7 7 4-7 4-4 7-4-7-7-4 7-4Z', 'M12 6 16 12l-4 6-4-6Z'],
  Scarlet: ['red', 'm12 2 9 4-2 12-7 4-7-4L3 6Z', 'm12 5 5 10-5-3-5 3Zm0 9 3 3-3 2-3-2Z'],
  Violet: ['plum', 'm12 2 9 4-2 12-7 4-7-4L3 6Z', 'm12 19-5-10 5 3 5-3Zm0-9-3-3 3-2 3 2Z'],
  'Legends: Z-A': ['green', 'M2 3h20v4L11 17h11v4H2v-4L13 7H2Z', 'M4 4h11l-3 2H4Zm6 16 3-2h7v2Z'],
};

const titles: Readonly<Record<string, string>> = {
  'Legends Za': 'Legends: Z-A',
  'Legends Arceus': 'Legends: Arceus',
  'Lets Go Eevee': "Let's Go Eevee",
  'Lets Go Pikachu': "Let's Go Pikachu",
  Firered: 'FireRed',
  Leafgreen: 'LeafGreen',
  Heartgold: 'HeartGold',
  Soulsilver: 'SoulSilver',
  BD: 'Brilliant Diamond',
  SP: 'Shining Pearl',
  "Let's Go": "Let's Go Pikachu / Let's Go Eevee",
};
export function gameNames(version: string): string[] {
  return (titles[version] ?? version).split(' / ').map((name) => titles[name] ?? name);
}
