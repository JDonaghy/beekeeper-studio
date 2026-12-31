// A `PinStore` that keeps pins in memory and forgets them on exit: what
// `main.ts` uses when the caller injects its own connection store (the
// tests do), and what an unsaved connection's pins live in, as Beekeeper
// keeps those only until it disconnects.

import { nextPinPosition, pinMatches, type Pin, type PinScope, type PinStore, type PinTarget } from "./pin-store.ts";

export function createMemoryPinStore(): PinStore {
  const pins: (Pin & PinScope)[] = [];
  let nextId = 1;
  const inScope = (scope: PinScope) =>
    pins.filter((p) => p.connectionId === scope.connectionId && p.databaseName === scope.databaseName).sort((a, b) => a.position - b.position);
  const view = ({ connectionId: _c, databaseName: _d, ...pin }: Pin & PinScope): Pin => ({ ...pin });

  return {
    async list(scope: PinScope) {
      return inScope(scope).map(view);
    },
    async add(scope: PinScope, target: PinTarget) {
      const current = inScope(scope);
      const existing = current.find((p) => pinMatches(p, target));
      if (existing) return view(existing);
      const pin = { ...scope, id: nextId++, name: target.name, schema: target.schema ?? null, kind: target.kind, position: nextPinPosition(current) };
      pins.push(pin);
      return view(pin);
    },
    async remove(id: number) {
      const at = pins.findIndex((p) => p.id === id);
      if (at !== -1) pins.splice(at, 1);
    },
  };
}
