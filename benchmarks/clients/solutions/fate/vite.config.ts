import { fate } from '@nkzw/fate/vite';

export default {
  plugins: [fate({ module: './mapping.ts', transport: 'graphql', tsconfigFile: false })],
};
