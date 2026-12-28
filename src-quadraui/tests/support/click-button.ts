// Clicks a button by id. `@quadraui/node/testing`'s own `Widget.click()`
// clicks the first place the button's label text appears anywhere on screen,
// so a "Connect" button is missed for the "Connect" inside "Connection Type"
// above it. A TUI button paints as `[ label ]`, which appears only on the
// button itself, so that is the text clicked here.

type Harness = any;

export function clickButton(h: Harness, id: string): void {
  const label = h.find({ id }).textOf("label");
  if (!label) throw new Error(`button ${id} has no label to click`);
  h.clickText(`[ ${label} ]`);
}
