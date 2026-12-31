// The pinned-entities store the sidebar talks to: Beekeeper's `PinnedEntity`
// ("Pinned" in the entity list). A pin belongs to one saved connection and
// one database on it, and names a table or view by schema and name, so it
// survives the table list being reloaded in a different order. Same rules
// as `query-store.ts`: async methods, plain JSON data, and no runtime
// imports, so a browser build can include it.

/** Which saved connection and database a set of pins belongs to. */
export interface PinScope {
  connectionId: number;
  /** The database the session opened: a SQLite file's path, else the database name. */
  databaseName: string;
}

/** The entity a pin names. */
export interface PinTarget {
  name: string;
  schema: string | null;
  kind: "table" | "view";
}

export interface Pin extends PinTarget {
  id: number;
  /** Pins list in ascending position; a new pin goes after the last one. */
  position: number;
}

export interface PinStore {
  /** The scope's pins, in position order. */
  list(scope: PinScope): Promise<Pin[]>;
  /** Pins `target` after the scope's last pin, or returns its existing pin. */
  add(scope: PinScope, target: PinTarget): Promise<Pin>;
  remove(id: number): Promise<void>;
}

/** Whether `pin` names `target`, by name, schema and kind, as Beekeeper's `PinnedEntity.matches` does. */
export function pinMatches(pin: PinTarget, target: PinTarget): boolean {
  return pin.name === target.name && (pin.schema ?? null) === (target.schema ?? null) && pin.kind === target.kind;
}

/** The position a new pin takes after `pins`. */
export function nextPinPosition(pins: Pin[]): number {
  return pins.reduce((max, p) => Math.max(max, p.position), 0) + 1;
}
