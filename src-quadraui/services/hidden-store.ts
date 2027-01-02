// The hidden-entities store the sidebar talks to: Beekeeper's `HiddenEntity`
// ("Hide" in a table's menu, "Hidden Entities" to unhide). A hidden entity
// belongs to one saved connection and one database on it, and names a table
// or view by schema and name. Same rules as `pin-store.ts`: async methods,
// plain JSON data, and no runtime imports, so a browser build can include it.

/** Which saved connection and database a set of hidden entities belongs to. */
export interface HiddenScope {
  connectionId: number;
  /** The database the session opened: a SQLite file's path, else the database name. */
  databaseName: string;
}

/** The entity a hide names. */
export interface HiddenTarget {
  name: string;
  schema: string | null;
  kind: "table" | "view";
}

export interface HiddenEntity extends HiddenTarget {
  id: number;
}

export interface HiddenStore {
  /** The scope's hidden entities, in the order they were hidden. */
  list(scope: HiddenScope): Promise<HiddenEntity[]>;
  /** Hides `target`, or returns its existing row. */
  add(scope: HiddenScope, target: HiddenTarget): Promise<HiddenEntity>;
  /** Unhides the entity with this id. */
  remove(id: number): Promise<void>;
}

/** Whether `hidden` names `target`, by name, schema and kind, as Beekeeper's `HiddenEntity.matches` does. */
export function hiddenMatches(hidden: HiddenTarget, target: HiddenTarget): boolean {
  return hidden.name === target.name && (hidden.schema ?? null) === (target.schema ?? null) && hidden.kind === target.kind;
}
