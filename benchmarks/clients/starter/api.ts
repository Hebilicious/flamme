import type { Transport } from './contract.js';
export type Card = { id: string; title: string };
export type Create = (
  send: Transport,
  snapshot?: string,
) => {
  load(id: string): Promise<unknown>;
  read(id: string): Card | null | undefined;
  snapshot(): string;
  subscribe(id: string, notify: () => void): () => void;
  rename(id: string, title: string, optimistic: boolean): Promise<boolean>;
};
