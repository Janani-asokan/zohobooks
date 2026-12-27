import { describe, expect, it } from 'vitest';
import { bestHowTo, HOWTO, itemWords, understand } from './supportBot';

describe('help bot understanding', () => {
  it('finds stock questions and the item words', () => {
    expect(understand('What is the stock of HP 680 ink?')).toEqual({ kind: 'stock', query: 'hp 680 ink' });
    expect(understand('how many logitech mouse do we have')).toEqual({ kind: 'stock', query: 'logitech mouse' });
    expect(understand('sandisk pen drive available?')).toEqual({ kind: 'stock', query: 'sandisk pen drive' });
    expect(itemWords('Stock of Dell 24" monitor please')).toEqual(['dell', '24', 'monitor']);
  });
  it('finds invoice numbers', () => {
    expect(understand('status of invoice INV-2026-27-0013')).toEqual({ kind: 'invoice', number: 'INV-2026-27-0013' });
    expect(understand('INV-0042 paid?')).toEqual({ kind: 'invoice', number: 'INV-0042' });
    expect(understand('bill MYPH/26-27/0007 not printing')).toEqual({ kind: 'invoice', number: 'MYPH/26-27/0007' });
  });
  it('finds money questions', () => {
    expect(understand('How much does Nila Textiles owe?')).toEqual({ kind: 'dues', who: 'nila textiles' });
    expect(understand('outstanding of menon associates')).toEqual({ kind: 'dues', who: 'menon associates' });
    expect(understand('which bills are overdue')).toEqual({ kind: 'overdue' });
    expect(understand("today's sales")).toEqual({ kind: 'sales_today' });
    expect(understand('what is low on stock')).toEqual({ kind: 'low_stock' });
  });
  it('matches how-to answers and asks for a person', () => {
    expect(understand('How do I record a payment?')).toEqual({ kind: 'howto', id: 'payment' });
    expect(understand('transfer code not received')).toEqual({ kind: 'howto', id: 'receipt_code' });
    expect(understand('how to file gstr-1')).toEqual({ kind: 'howto', id: 'gst_return' });
    expect(understand('thermal printer printing on A4')).toEqual({ kind: 'howto', id: 'printer' });
    expect(understand('how do I transfer stock to branch')).toEqual({ kind: 'howto', id: 'transfer' });
    expect(understand('I want to talk to a person')).toEqual({ kind: 'human' });
    expect(understand('not solved, call me')).toEqual({ kind: 'human' });
    expect(understand('hello')).toEqual({ kind: 'greeting' });
    expect(understand('asdf qwer')).toEqual({ kind: 'unknown' });
    expect(bestHowTo('xyz')).toBeNull();
  });

  /*
   * The newer help entries, asked the way a shop owner actually asks. An answer nobody can reach is not help,
   * and these cover the two things support hears about most -- the scanner not working, and hours looking wrong.
   */
  it('answers the questions the attendance scanner creates', () => {
    expect(understand('my mantra mfs100 scanner is not found')).toEqual({ kind: 'howto', id: 'rd-scanner' });
    expect(understand('how do I install the driver for the fingerprint scanner')).toEqual({ kind: 'howto', id: 'rd-scanner' });
    expect(understand('how to register fingerprint for new staff')).toEqual({ kind: 'howto', id: 'thumb-register' });
    expect(understand('kiosk key lost')).toEqual({ kind: 'howto', id: 'kiosk' });
    expect(understand('how do I set up the shop tablet')).toEqual({ kind: 'howto', id: 'kiosk' });
  });

  it('answers the consent question, because the law makes the shop answer for it', () => {
    expect(understand('what is dpdp consent for fingerprint')).toEqual({ kind: 'howto', id: 'thumb-consent' });
    expect(understand('staff wants to withdraw consent')).toEqual({ kind: 'howto', id: 'thumb-consent' });
  });

  it('explains hours before an owner concludes the software is cheating them', () => {
    expect(understand('payable hours wrong after lunch break')).toEqual({ kind: 'howto', id: 'multi-punch' });
    expect(understand('can staff do multiple check in a day')).toEqual({ kind: 'howto', id: 'multi-punch' });
    expect(understand('how does split shift work')).toEqual({ kind: 'howto', id: 'multi-punch' });
  });

  it('answers the yearly and the money questions', () => {
    expect(understand('how to start new financial year')).toEqual({ kind: 'howto', id: 'financial-year' });
    expect(understand('will previous year data be deleted')).toEqual({ kind: 'howto', id: 'financial-year' });
    expect(understand('my payment failed why')).toEqual({ kind: 'howto', id: 'billing-history' });
    expect(understand('how do I cancel subscription')).toEqual({ kind: 'howto', id: 'billing-history' });
    expect(understand('import customers from tally')).toEqual({ kind: 'howto', id: 'tally-import' });
  });

  it('keeps every answer reachable and every link pointing somewhere', () => {
    // An entry no question reaches is dead weight, and a typo in a link is a dead end in the chat.
    for (const h of HOWTO) {
      expect(h.keywords.length, `${h.id} has no keywords`).toBeGreaterThan(0);
      expect(bestHowTo(h.keywords[0]!)?.id, `nothing matches ${h.id}'s own first keyword`).toBeTruthy();
      if (h.link) expect(h.link.to, `${h.id} link`).toMatch(/^\/app\//);
    }
  });
});
