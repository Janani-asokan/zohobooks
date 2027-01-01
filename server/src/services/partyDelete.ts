import { many, type Db } from '../db';

/** A place a customer or vendor can still be spoken for, and how to say it to the shop. */
export interface PartyRef { table: string; column: string; why: string }

export interface PartyDeleteResult {
  deleted: number;
  /** Kept back because something still refers to them; archived too where the table supports it. */
  archived: number;
  kept: Array<{ id: string; name: string; reason: string }>;
}

/**
 * Removing customers or suppliers for good.
 *
 * The rule is the same one the Items page follows: anything a document still names stays, because the
 * document has to go on meaning what it said, and an invoice that has been filed in a return has to go on
 * saying it for years. Those are archived where the table can be, and in every case they are named back to
 * the caller with the reason, so nothing is kept or dropped without the shop being told which.
 *
 * Records that are only the party's own trail -- a note, a loyalty line -- go with them.
 */
export async function deleteParties(
  db: Db,
  shopId: string,
  o: {
    table: 'customers' | 'vendors';
    ids: string[];
    /** Checked in order; the first hit is the reason shown. */
    refs: PartyRef[];
    /** Tables holding only this party's own trail, removed along with them. */
    own?: Array<{ table: string; column: string }>;
    /** False where the table has no archived column, so a kept record is simply left alone. */
    canArchive: boolean;
  },
): Promise<PartyDeleteResult> {
  const mine = (await many(db, `SELECT id, name FROM ${o.table} WHERE shop_id = $1 AND id = ANY($2::uuid[])`, [shopId, o.ids])) as Array<{ id: string; name: string }>;
  const ids = mine.map((r) => r.id);
  if (!ids.length) return { deleted: 0, archived: 0, kept: [] };

  const used = new Map<string, string>();
  for (const r of o.refs) {
    const rows = await many(db, `SELECT DISTINCT ${r.column} AS id FROM ${r.table} WHERE shop_id = $1 AND ${r.column} = ANY($2::uuid[])`, [shopId, ids]);
    for (const row of rows) if (row.id && !used.has(row.id)) used.set(row.id, r.why);
  }

  const free = ids.filter((id) => !used.has(id));
  if (free.length) {
    for (const t of o.own ?? []) await db.query(`DELETE FROM ${t.table} WHERE ${t.column} = ANY($1::uuid[])`, [free]);
    await db.query(`DELETE FROM ${o.table} WHERE shop_id = $1 AND id = ANY($2::uuid[])`, [shopId, free]);
  }
  const keptIds = [...used.keys()];
  if (keptIds.length && o.canArchive) await db.query(`UPDATE ${o.table} SET archived = true WHERE shop_id = $1 AND id = ANY($2::uuid[])`, [shopId, keptIds]);

  return {
    deleted: free.length,
    archived: o.canArchive ? keptIds.length : 0,
    kept: mine.filter((r) => used.has(r.id)).map((r) => ({ id: r.id, name: r.name, reason: used.get(r.id)! })).slice(0, 200),
  };
}

export const CUSTOMER_REFS: PartyRef[] = [
  { table: 'invoices', column: 'customer_id', why: 'an invoice' },
  { table: 'sales_orders', column: 'customer_id', why: 'a sales order' },
  { table: 'delivery_challans', column: 'customer_id', why: 'a delivery challan' },
  { table: 'recurring_profiles', column: 'customer_id', why: 'a repeating invoice' },
  { table: 'warehouse_licenses', column: 'customer_id', why: 'a warehouse licence' },
  { table: 'field_visits', column: 'customer_id', why: 'a field visit' },
];

/** Only this customer's own trail: notes and loyalty lines, which mean nothing once they are gone. */
export const CUSTOMER_OWN = [
  { table: 'customer_activity', column: 'customer_id' },
  { table: 'loyalty_ledger', column: 'customer_id' },
];

export const VENDOR_REFS: PartyRef[] = [
  { table: 'bills', column: 'vendor_id', why: 'a purchase bill' },
  { table: 'purchase_orders', column: 'vendor_id', why: 'a purchase order' },
  { table: 'expenses', column: 'vendor_id', why: 'an expense' },
  { table: 'bill_payments', column: 'vendor_id', why: 'a payment' },
  { table: 'item_serials', column: 'vendor_id', why: 'a serial number on record' },
];
