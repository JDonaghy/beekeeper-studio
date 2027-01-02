// A `HiddenStore` that keeps hidden entities in memory and forgets them on
// exit: what `main.ts` uses when the caller injects its own connection store
// (the tests do), and for an unsaved connection, whose hidden entities last
// until it disconnects, as in Beekeeper.

import { hiddenMatches, type HiddenEntity, type HiddenScope, type HiddenStore, type HiddenTarget } from "./hidden-store.ts";

export function createMemoryHiddenStore(): HiddenStore {
  const rows: (HiddenEntity & HiddenScope)[] = [];
  let nextId = 1;
  const inScope = (scope: HiddenScope) => rows.filter((r) => r.connectionId === scope.connectionId && r.databaseName === scope.databaseName);
  const view = ({ connectionId: _c, databaseName: _d, ...row }: HiddenEntity & HiddenScope): HiddenEntity => ({ ...row });

  return {
    async list(scope: HiddenScope) {
      return inScope(scope).map(view);
    },
    async add(scope: HiddenScope, target: HiddenTarget) {
      const existing = inScope(scope).find((r) => hiddenMatches(r, target));
      if (existing) return view(existing);
      const row = { ...scope, id: nextId++, name: target.name, schema: target.schema ?? null, kind: target.kind };
      rows.push(row);
      return view(row);
    },
    async remove(id: number) {
      const at = rows.findIndex((r) => r.id === id);
      if (at !== -1) rows.splice(at, 1);
    },
  };
}
