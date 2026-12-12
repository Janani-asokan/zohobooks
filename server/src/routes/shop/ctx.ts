import type { Request, Response } from 'express';
import { userCtx, type UserCtx } from '../../auth';
import { withTenant, type Db } from '../../db';
import { h } from '../../http';
import type { Permission } from '../../../../shared/permissions';

/**
 * Work to run once the transaction has committed, and only if it commits: sending a customer a message, say.
 * Called from inside a T() handler. A rolled-back request never runs these, and a failure in one can neither
 * undo the request nor fail it, so a WhatsApp outage can never lose a payment that is already in the ledger.
 */
const PENDING = Symbol('afterCommit');
type WithPending = Request & { [PENDING]?: (() => void | Promise<unknown>)[] };

export function afterCommit(req: Request, fn: () => void | Promise<unknown>) {
  const r = req as WithPending;
  (r[PENDING] ??= []).push(fn);
}

/** Handler that runs inside a tenant-scoped transaction. Returning a value sends it as JSON. */
export const T = (fn: (db: Db, req: Request, c: UserCtx, res: Response) => Promise<unknown>) =>
  h(async (req, res) => {
    const c = userCtx(req);
    const out = await withTenant(c.shopId, (db) => fn(db, req, c, res));
    for (const fire of (req as WithPending)[PENDING] ?? []) void Promise.resolve().then(fire).catch(() => {});
    if (!res.headersSent) res.json(out ?? { ok: true });
  });

export const allowed = (c: UserCtx, p: Permission) => c.permissions.includes(p);
