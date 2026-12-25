import type { DocRow, PartyRow } from './appTypes';

export interface DocShareRequest {
  doc: DocRow;
  party?: PartyRow | null;
  autoPrint?: boolean;
}

type Listener = (req: DocShareRequest | null) => void;

const listeners = new Set<Listener>();

export function openDocShare(doc: DocRow, party?: PartyRow | null, opts?: { autoPrint?: boolean }): void {
  const payload: DocShareRequest = { doc, party: party ?? null, autoPrint: Boolean(opts?.autoPrint) };
  listeners.forEach((cb) => cb(payload));
}

export function closeDocShare(): void {
  listeners.forEach((cb) => cb(null));
}

export function subscribeDocShare(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
