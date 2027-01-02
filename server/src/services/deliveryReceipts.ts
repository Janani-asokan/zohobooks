/**
 * What happened to the texts we send.
 *
 * MSG91 replying "success" means it took the message off our hands, not that anybody received it. Until now that
 * was the end of the story: an unapproved template, a number that is not on WhatsApp and a phone at the bottom of
 * a river all looked identical from here, and "I never got the code" could not be answered with anything but a
 * shrug. Every send is recorded here as `accepted`, and a delivery report moves it to `delivered` or `failed`.
 * The ones that never move are the point of the exercise.
 *
 * MSG91 does not publish the shape of that callback -- its public documentation covers the send APIs and the
 * pull-style log APIs, and says nothing about a push. So this reads defensively: it looks for the reference, the
 * number and the status under every name those fields plausibly carry, and whatever it cannot make sense of is
 * still stored whole in `report`, counted, and shown to a super admin. Guessing a field name and silently
 * dropping every report would be worse than not building this at all, because it would look like it worked.
 */
import { query } from '../db';



export type Channel = 'sms' | 'whatsapp';
export type SendStatus = 'accepted' | 'delivered' | 'read' | 'failed' | 'unknown';

export interface SendRecord {
  channel: Channel;
  feature: string;
  providerRef: string;
  mobile: string;
  shopId?: string | null;
  provider?: string;
}

/** Digits only, country code included, so a report quoting 919840012345 or +91-98400-12345 matches one row. */
export const normaliseMobile = (v: unknown): string => {
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return '';
  // A bare ten-digit Indian number and the same number with its country code are the same phone.
  return d.length === 10 ? `91${d}` : d;
};

/**
 * Records a message we have just handed to the provider. Never throws: a message that went out must not be undone
 * by a bookkeeping failure, and losing the receipt trail is better than losing the message.
 */
export async function recordSend(s: SendRecord): Promise<string | null> {
  try {
    const [row] = await query<{ id: string }>(
      `INSERT INTO message_sends (channel, feature, provider, provider_ref, mobile, shop_id)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [s.channel, s.feature || 'other', s.provider ?? 'msg91', String(s.providerRef ?? '').slice(0, 200),
        normaliseMobile(s.mobile), s.shopId ?? null],
    );
    return row?.id ?? null;
  } catch (e) {
    console.error('[receipts] could not record a send:', (e as Error).message);
    return null;
  }
}

/* ---------- Reading a report whose shape nobody has written down ---------- */

/** Every name a provider might reasonably give the same thing. Longest, most specific names are tried first. */
const REF_KEYS = ['requestid', 'request_id', 'reqid', 'req_id', 'messageid', 'message_id', 'msgid', 'msg_id', 'id'];
const NUMBER_KEYS = ['mobile', 'mobiles', 'number', 'recipient', 'to', 'msisdn', 'phone', 'wa_id'];
const STATUS_KEYS = ['status', 'state', 'delivery_status', 'deliverystatus', 'event', 'description', 'desc'];

/** Walks a payload of unknown depth and returns the first value under any of `keys`. */
function dig(payload: unknown, keys: string[], depth = 0): string {
  if (depth > 6 || payload == null) return '';
  if (Array.isArray(payload)) {
    for (const item of payload) { const found = dig(item, keys, depth + 1); if (found) return found; }
    return '';
  }
  if (typeof payload !== 'object') return '';
  const entries = Object.entries(payload as Record<string, unknown>);
  const lower = new Map(entries.map(([k, v]) => [k.toLowerCase().replace(/[^a-z_]/g, ''), v]));
  for (const key of keys) {
    const v = lower.get(key);
    if (v != null && (typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim();
  }
  // Nothing at this level: the report may wrap the interesting part in data, body, entry, report, ...
  for (const [, v] of entries) {
    if (v && typeof v === 'object') { const found = dig(v, keys, depth + 1); if (found) return found; }
  }
  return '';
}

/**
 * Maps a provider's word for what happened onto ours. Deliberately narrow: anything not clearly a delivery, a
 * read receipt or a failure becomes `unknown`, which is stored and shown rather than quietly called a success.
 * Calling an unrecognised status "delivered" is the one mistake that would make this whole table a liar.
 */
export function readStatus(raw: string): SendStatus {
  const s = raw.toLowerCase();
  if (!s) return 'unknown';
  // A negated delivery is a failure, and it has to be caught before the plain "deliver" test below -- otherwise
  // "not_delivered" falls past both and lands on `unknown`, which is safe but less useful than the truth.
  if (/undeliver|not[_ -]?deliver|never[_ -]?deliver/.test(s)) return 'failed';
  if (/\b(read|seen)\b/.test(s)) return 'read';
  if (/deliver/.test(s) && !/fail/.test(s)) return 'delivered';
  if (/\b(dnd|blocked|rejected|expired|failed|failure|error|bounce|invalid)\b/.test(s)) return 'failed';
  if (/^(1|17|delivrd|success|sent|submitted|accepted|queued|pending)$/.test(s)) {
    // "sent" and "queued" are the provider repeating itself, not news. Neither confirms nor denies delivery.
    return 'accepted';
  }
  if (/^(2|3|4|5|6|7|8|9|13|16|25|26|27|28|29|30)$/.test(s)) return 'failed'; // MSG91's numeric failure codes
  return 'unknown';
}

export interface ReceiptOutcome {
  matched: number;
  status: SendStatus;
  ref: string;
  mobile: string;
  detail: string;
}

/**
 * Applies one delivery report. Matches on the provider's reference where there is one, and falls back to the most
 * recent unconfirmed message to that number, because a report naming only a number is still worth more than
 * nothing. Returns what it understood, so the caller can keep count of the reports it could not read.
 */
export async function applyReceipt(payload: unknown): Promise<ReceiptOutcome> {
  const ref = dig(payload, REF_KEYS).slice(0, 200);
  const mobile = normaliseMobile(dig(payload, NUMBER_KEYS));
  const detail = dig(payload, STATUS_KEYS).slice(0, 300);
  const status = readStatus(detail);

  // An unreadable report is still kept: it is the evidence for getting the next version of this right.
  if (!ref && !mobile) {
    await query(
      `INSERT INTO message_sends (channel, feature, provider_ref, mobile, status, status_detail, sent_at, reported_at, report)
       VALUES ('unknown', 'unmatched_report', '', '', 'unknown', $1, now(), now(), $2)`,
      [detail || 'a report we could not read', JSON.stringify(payload ?? null)],
    ).catch((e) => console.error('[receipts] could not store an unreadable report:', (e as Error).message));
    return { matched: 0, status: 'unknown', ref: '', mobile: '', detail };
  }

  /*
   * A status that is only the provider repeating "accepted" must not overwrite a delivery already recorded, and
   * must not stamp reported_at -- otherwise a message would count as confirmed on the strength of no news at all.
   */
  const confirming = status !== 'accepted';
  const rows = ref
    ? await query<{ id: string }>(
      `UPDATE message_sends SET status = $1, status_detail = $2,
         reported_at = CASE WHEN $4 THEN now() ELSE reported_at END, report = $3
       WHERE provider_ref = $5 AND provider_ref <> '' AND ($4 OR reported_at IS NULL) RETURNING id`,
      [confirming ? status : 'accepted', detail, JSON.stringify(payload ?? null), confirming, ref],
    )
    : await query<{ id: string }>(
      `UPDATE message_sends SET status = $1, status_detail = $2,
         reported_at = CASE WHEN $4 THEN now() ELSE reported_at END, report = $3
       WHERE id = (SELECT id FROM message_sends WHERE mobile = $5 AND mobile <> '' AND reported_at IS NULL
                   ORDER BY sent_at DESC LIMIT 1) RETURNING id`,
      [confirming ? status : 'accepted', detail, JSON.stringify(payload ?? null), confirming, mobile],
    );

  if (!rows.length) {
    // A report for a message we have no record of -- kept, because it still says the provider is talking to us.
    await query(
      `INSERT INTO message_sends (channel, feature, provider_ref, mobile, status, status_detail, sent_at, reported_at, report)
       VALUES ('unknown', 'unmatched_report', $1, $2, $3, $4, now(), now(), $5)`,
      [ref, mobile, status, detail, JSON.stringify(payload ?? null)],
    ).catch((e) => console.error('[receipts] could not store an unmatched report:', (e as Error).message));
  }
  return { matched: rows.length, status, ref, mobile, detail };
}

/* ---------- What a super admin needs to see ---------- */

export interface ReceiptSummary {
  accepted: number;
  delivered: number;
  failed: number;
  unknown: number;
  unconfirmed: number;
  unreadableReports: number;
  oldestUnconfirmed: string | null;
}

/**
 * The state of the last `days` days. `unconfirmed` is the number that matters: messages the provider took and
 * never mentioned again. A high count against a low `delivered` usually means no delivery reports are reaching
 * us at all, which is itself worth knowing.
 */
export async function receiptSummary(days = 7): Promise<ReceiptSummary> {
  const [r] = await query<Record<string, string>>(`
    SELECT
      count(*) FILTER (WHERE status = 'accepted' AND feature <> 'unmatched_report')        AS accepted,
      count(*) FILTER (WHERE status IN ('delivered','read'))                               AS delivered,
      count(*) FILTER (WHERE status = 'failed')                                            AS failed,
      count(*) FILTER (WHERE status = 'unknown' AND feature <> 'unmatched_report')          AS unknown,
      count(*) FILTER (WHERE reported_at IS NULL AND feature <> 'unmatched_report')         AS unconfirmed,
      count(*) FILTER (WHERE feature = 'unmatched_report')                                  AS unreadable,
      min(sent_at) FILTER (WHERE reported_at IS NULL AND feature <> 'unmatched_report')     AS oldest
    FROM message_sends WHERE sent_at >= now() - make_interval(days => $1)`, [days]);
  const n = (k: string) => Number(r?.[k] ?? 0);
  return {
    accepted: n('accepted'),
    delivered: n('delivered'),
    failed: n('failed'),
    unknown: n('unknown'),
    unconfirmed: n('unconfirmed'),
    unreadableReports: n('unreadable'),
    oldestUnconfirmed: r?.oldest ? new Date(r.oldest).toISOString() : null,
  };
}

/** How many days of receipts to keep. Shorter than the API log: these rows carry phone numbers. */
export const RECEIPT_DAYS = Math.max(7, Math.min(400, Number(process.env.RECEIPT_LOG_DAYS) || 90));

export async function trimReceipts() {
  await query('DELETE FROM message_sends WHERE sent_at < now() - make_interval(days => $1)', [RECEIPT_DAYS]);
}
