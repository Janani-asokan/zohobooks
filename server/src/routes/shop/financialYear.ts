import { Router } from 'express';
import { perm } from '../../auth';
import { audit } from '../../audit';
import { fyState, openNewYear } from '../../services/financialYear';
import { T } from './ctx';

/*
 * The financial year a shop is working in, and the act of moving to the next one.
 *
 * Deliberately only two endpoints. Nothing here moves, copies or deletes a row: the whole effect of opening a
 * year is that new documents start numbering from 1 again. Last year's papers stay in their tables, keep
 * their numbers, stay in search and stay in every report that covers their dates.
 */
export const financialYearRouter = Router();

financialYearRouter.get('/financial-year', T(async (db, _req, c) => fyState(db, c.shopId)));

/**
 * Close the year and open the one the calendar is in.
 *
 * Owner-level, because the numbering of every document from here on changes, and the shop should be able to
 * say who did it and when. It is safe to press twice: the second press finds the year already open and says
 * so rather than closing anything.
 */
financialYearRouter.post('/financial-year/open', perm('admin'), T(async (db, req, c) => {
  const moved = await openNewYear(db, c.shopId, c.id);
  await audit(db, req, c.shopId, 'update', 'financial_year', moved.to, moved);
  return { ...moved, ...(await fyState(db, c.shopId)) };
}));
