/**
 * Helpers for tests that pin a component's wiring against its source, because
 * this app has no component test runner. Each one scopes a check to the
 * construct it names, so an import line or a comment cannot satisfy it.
 */

/** The text between the matching brackets that open at `open`. */
export function balanced(source: string, open: number, opener: string, closer: string): string {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === opener) depth += 1;
    else if (source[i] === closer) {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`unterminated ${opener} at ${open}`);
}

/**
 * The `{ ... }` block that follows a marker, brace-matched.
 *
 * Throws when the marker is absent, which is itself the guard: deleting the
 * branch fails the test rather than vacuously passing it.
 */
export function blockAfter(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`"${marker}" is not in the source any more`);
  const open = source.indexOf("{", start);
  if (open === -1) throw new Error(`no block after "${marker}"`);
  return balanced(source, open, "{", "}");
}

/** The argument list of every `name(...)` call in a source, whole. */
export function callArguments(source: string, name: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(`${name}(`, from);
    if (at === -1) return out;
    out.push(balanced(source, at + name.length, "(", ")"));
    from = at + name.length;
  }
}

/** Everything between two markers, for a region that is neither a block nor a call. */
export function sliceBetween(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  if (start === -1) throw new Error(`"${from}" is not in the source any more`);
  const end = source.indexOf(to, start);
  if (end === -1) throw new Error(`"${to}" does not follow "${from}"`);
  return source.slice(start, end + to.length);
}
