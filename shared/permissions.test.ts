import { describe, expect, it } from 'vitest';
import { GRANTABLE, PERMISSIONS, PERMISSION_GROUPS, ROLE_PERMISSIONS, STAFF_ROLES, hirableRoles, isStrongPassword, rolePermissions, type Permission } from './permissions';

/*
 * Who can do what. A mistake here is not a wrong number on a screen -- it is a salesman seeing the shop's
 * margins, or an owner unable to reach their own settings. None of it was guarded before.
 */
const ALL = Object.keys(PERMISSIONS) as Permission[];

describe('roles and what they may do', () => {
  it('keeps administration with the owner and nobody else', () => {
    expect(ROLE_PERMISSIONS.Owner).toContain('admin');
    for (const r of STAFF_ROLES) expect(ROLE_PERMISSIONS[r], r).not.toContain('admin');
    // It cannot be handed out as a custom permission either, which is the only way a shop could grant it.
    expect(GRANTABLE).not.toContain('admin');
    expect(rolePermissions('Manager', ['admin', 'sales.write'])).toEqual(['sales.write']);
  });

  it('gives the owner everything, whatever a shop has customised', () => {
    expect(rolePermissions('Owner')).toEqual(ALL);
    expect(rolePermissions('Owner', [])).toEqual(ALL);   // an empty custom list must not lock the owner out
  });

  it('uses the shop’s own list when it has one, and the defaults when it does not', () => {
    expect(rolePermissions('Viewer')).toEqual(ROLE_PERMISSIONS.Viewer);
    expect(rolePermissions('Viewer', null)).toEqual(ROLE_PERMISSIONS.Viewer);
    expect(rolePermissions('Viewer', ['reports.read'])).toEqual(['reports.read']);
    // Anything not a real permission is dropped rather than carried about as a string.
    expect(rolePermissions('Viewer', ['reports.read', 'not.a.permission'])).toEqual(['reports.read']);
  });

  it('never lets a role hold a permission that does not exist', () => {
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS))
      for (const p of perms) expect(ALL, `${role} holds ${p}`).toContain(p);
  });

  it('shows every permission somewhere in the roles matrix', () => {
    // One missing from the groups is one a shop can never grant or take away on that screen.
    const shown = PERMISSION_GROUPS.flatMap((g) => g.permissions);
    expect([...shown].sort()).toEqual([...ALL].sort());
    expect(shown.length, 'a permission is listed in two groups').toBe(new Set(shown).size);
  });

  it('keeps the quiet roles quiet', () => {
    // A collector walks a lending round with cash. Nothing else.
    expect(ROLE_PERMISSIONS.Collector).toEqual(['lending.collect']);
    // Sales staff must not see what the shop paid for its stock.
    expect(ROLE_PERMISSIONS['Sales Staff']).not.toContain('items.cost');
    expect(ROLE_PERMISSIONS['Sales Staff']).not.toContain('reports.read');
    // A viewer views.
    for (const p of ROLE_PERMISSIONS.Viewer) expect(p, `Viewer holds ${p}`).not.toMatch(/\.write$|^admin$|\.override$|\.manage$/);
  });

  it('offers Collector only to a shop that lends', () => {
    expect(hirableRoles(false)).not.toContain('Collector');
    expect(hirableRoles(true)).toContain('Collector');
  });

  it('holds the password rule to what the hint promises', () => {
    expect(isStrongPassword('abcd1234')).toBe(true);
    expect(isStrongPassword('abcdefgh')).toBe(false);   // no digit
    expect(isStrongPassword('12345678')).toBe(false);   // no letter
    expect(isStrongPassword('abc1234')).toBe(false);    // too short
  });
});
