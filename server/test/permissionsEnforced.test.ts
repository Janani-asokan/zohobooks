import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GRANTABLE, PERMISSIONS } from '../../shared/permissions';

/*
 * A permission nobody checks is a promise we do not keep.
 *
 * The owner ticks boxes in Settings > Team and believes they have decided what a role may do. If a key is in
 * the catalogue but nothing on the server reads it, the box is decoration: the screen disappears from the
 * menu, and the request behind it still succeeds for anyone who types the address. The UI hiding something
 * is not the same as the server refusing it.
 *
 * All 23 keys are enforced today, by perm() as middleware or by allowed(c, '...') inside a handler -- both
 * count, because a rule like "your own visit, or anyone's if you may see the team" cannot be middleware.
 * This exists so the next key added cannot quietly arrive with nothing behind it.
 */
const SERVER = join(new URL('.', import.meta.url).pathname, '../src');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

describe('the permissions an owner can grant', () => {
  const code = sources(SERVER).map((f) => readFileSync(f, 'utf8')).join('\n');

  it('is reading the server source, not an empty string', () => {
    // Without this the check below would pass by having nothing to look through.
    expect(sources(SERVER).length, 'no server sources found').toBeGreaterThan(20);
    expect(code).toContain("perm('admin')");
  });

  it('enforces every one of them somewhere on the server', () => {
    const unenforced = Object.keys(PERMISSIONS).filter((p) => !code.includes(`perm('${p}')`) && !code.includes(`'${p}'`));
    expect(unenforced, 'these can be granted or withheld in Settings > Team and nothing on the server reads them').toEqual([]);
  });

  it('never offers a role the one permission that is not grantable', () => {
    // 'admin' is the shop owner's own authority; GRANTABLE is everything except it.
    expect(GRANTABLE).not.toContain('admin');
    expect([...GRANTABLE].sort()).toEqual(Object.keys(PERMISSIONS).filter((p) => p !== 'admin').sort());
  });
});
