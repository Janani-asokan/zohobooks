import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * No link may point nowhere.
 *
 * A <Link to="..."> with no matching <Route> does not fail loudly: it falls through to the catch-all, which
 * sends a signed-out visitor to the sign-in page. That is how "Talk to us" on the public biometric section
 * came to open a login form instead of the contact page -- a dead end on a marketing page, and nothing in the
 * build or the type checker had a word to say about it.
 */
const SRC = new URL('.', import.meta.url).pathname;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** The routes App.tsx defines, as full paths, following how they nest. */
function routeTable(): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  let buf = '';
  for (const raw of readFileSync(join(SRC, 'App.tsx'), 'utf8').split('\n')) {
    const line = raw.trim();
    if (!buf && !line.startsWith('<Route') && line !== '</Route>') continue;
    buf = buf ? `${buf} ${line}` : line;
    if (!buf.endsWith('>')) continue;            // a tag spread over lines
    const tag = buf;
    buf = '';
    if (tag === '</Route>') { stack.pop(); continue; }
    const parent = stack[stack.length - 1] ?? '';
    // Self-closing is decided by how the tag ENDS, not by the "/>" inside element={<Thing />}.
    const selfClosing = /\/>$/.test(tag);
    if (/\sindex\b/.test(tag)) { out.push(parent || '/'); continue; }
    const path = /\spath="([^"]+)"/.exec(tag)?.[1];
    if (!path) continue;
    const full = (path.startsWith('/') ? path : `${parent}/${path}`).replace(/\/{2,}/g, '/');
    out.push(full);
    if (!selfClosing) stack.push(full);
  }
  return out;
}

const clean = (p: string) => (p.split('?')[0]!.split('#')[0]!.replace(/\/+$/, '') || '/');

describe('every internal link goes somewhere', () => {
  const routes = routeTable();

  it('reads the route table out of App.tsx', () => {
    // If this ever collapses, the test below would pass by having nothing to check against.
    expect(routes.length, 'no routes parsed -- the check below would be meaningless').toBeGreaterThan(80);
    for (const r of ['/login', '/pricing', '/policies/:slug', '/app/pos', '/super-admin/configuration']) expect(routes, `route table is missing ${r}`).toContain(r);
  });

  /** The routes as regexes, with the root catch-all left out. */
  function routeMatchers(): RegExp[] {
    // "/*" is the root catch-all. A nested one like /app/hr/* is kept, because it really does hand every
    // path below it to a child router, but the root one swallows everything -- including a dead link.
    const real = routes.filter((r) => !/^\/?\*$/.test(clean(r)));
    expect(real.length, 'every route looks like a catch-all; this check would pass for anything').toBeGreaterThan(80);
    return real.map((r) => new RegExp(`^${clean(r).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z0-9_]+/g, '[^/]+').replace(/\/\*$/, '(/.*)?').replace(/\*/g, '.*')}$`));
  }

  it('points every <Link>, <NavLink>, <Navigate>, anchor and navigate() at a real route', () => {
    const matchers = routeMatchers();
    const known = (p: string) => matchers.some((m) => m.test(clean(p)));

    const dead: string[] = [];
    for (const file of files(SRC)) {
      if (file.endsWith('App.tsx')) continue;
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/(?:<Link\s[^>]*?\bto=|<NavLink\s[^>]*?\bto=|<Navigate\s[^>]*?\bto=|<a\s[^>]*?\bhref=|navigate\()\s*['"](\/[^'"]*)['"]/gs))
        if (!known(m[1]!)) dead.push(`${m[1]} (in ${file.replace(SRC, '')})`);
    }
    expect([...new Set(dead)], 'these links fall through to the catch-all, which sends a visitor to the sign-in page').toEqual([]);
  });

  it('points every link the help chat hands out at a real route', () => {
    /*
     * The support chat answers with links ({ label, to }) that the browser then navigates to, and the licence
     * reminders do the same. A typo in one of those paths is invisible on the server and lands the shopkeeper
     * on the sign-in page, so they are checked against the very same route table.
     */
    const matchers = routeMatchers();
    const dead: string[] = [];
    for (const dir of ['../server/src', '../shared']) {
      for (const file of files(join(SRC, dir))) {
        for (const m of readFileSync(file, 'utf8').matchAll(/\bto:\s*[`'"](\/[^`'"]*)[`'"]/g)) {
          const path = m[1]!.replace(/\$\{[^}]*\}/g, '1');   // a value substituted in at runtime
          if (!matchers.some((x) => x.test(clean(path)))) dead.push(`${path} (in ${file.replace(SRC, '')})`);
        }
      }
    }
    expect([...new Set(dead)], 'the help chat offers these, and they go nowhere').toEqual([]);
  });
});
