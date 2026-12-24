/**
 * What a staff member is told before their fingerprint is taken, and the record that they agreed.
 *
 * Kept here, in one place, for two reasons. The wording the person was shown has to be the wording that is
 * recorded against their consent -- a notice that drifts away from the record is worth nothing in a dispute.
 * And the same text has to appear on the enrolment screen, in the owner's printable record, and in the
 * employee's own copy, without three slightly different versions of the promise existing.
 *
 * Under the DPDP Act the shop is the Data Fiduciary for its staff's fingerprints and we are the Processor. The
 * notice is therefore written as the shop speaking to its own employee, not as us speaking to them.
 */

/** Bump this when the wording changes. An older consent keeps its own version, so it still says what was agreed. */
export const THUMB_NOTICE_VERSION = '2026-12-1';

/** The version written against people who were already enrolled before any of this was recorded. */
export const THUMB_NOTICE_UNRECORDED = 'before-consent-was-recorded';

export interface NoticePoint { title: string; text: string }

/**
 * The notice, in the order it is read.
 *
 * Deliberately short and specific. "We may process your biometric data for business purposes" is the kind of
 * sentence that gets signed without being read; what a person standing at a scanner actually wants to know is
 * whether the picture of their finger can be taken away and used somewhere else, and what happens when they
 * leave. Those are the first two points.
 */
export const THUMB_NOTICE: NoticePoint[] = [
  {
    title: 'Your fingerprint is not kept as a picture',
    text: 'The scanner turns your fingerprint into a string of numbers and only those numbers are stored. '
      + 'A fingerprint image cannot be rebuilt from them, and they cannot be used by the police, a bank or any '
      + 'other scanner. The numbers are locked with a key held on the server, not in this shop.',
  },
  {
    title: 'It is used for one thing only',
    text: 'To recognise you when you punch in and out at this shop, so your attendance is recorded against your '
      + 'name. It is not used to track where you are, and it is never sold, shared or sent to anyone else.',
  },
  {
    title: 'You can take this back at any time',
    text: 'Tell the shop owner and your stored fingerprint is deleted straight away — not hidden, deleted. '
      + 'You can then punch in the way the shop used before. Agreeing is your choice, and so is changing your mind.',
  },
  {
    title: 'It is deleted when you leave',
    text: 'When your employment at this shop ends, your stored fingerprint is deleted. Your attendance records '
      + 'stay, because they are the shop’s wage and employment records, but the fingerprint itself does not.',
  },
  {
    title: 'Who is responsible',
    text: 'This shop decides to use fingerprint attendance and is responsible for your data under the Digital '
      + 'Personal Data Protection Act. Corpus360 Lite only stores it on the shop’s behalf. You can ask the shop '
      + 'owner what is held about you, and ask for it to be corrected or deleted.',
  },
];

/** The sentence a person is agreeing to, shown next to the button. */
export const THUMB_CONSENT_STATEMENT =
  'I have read the above, I understand it, and I agree to my fingerprint being stored so that it can record '
  + 'my attendance at this shop. I know I can withdraw this at any time.';

/** Why enrolment is refused when nobody has agreed. Said the same way wherever it is refused. */
export const THUMB_CONSENT_REQUIRED =
  'This person has not yet agreed to having their fingerprint stored. Show them the notice on the Attendance '
  + 'screen and record their agreement first — the law requires it, and it takes a few seconds.';

export const THUMB_NOTICE_TEXT = (): string =>
  THUMB_NOTICE.map((p) => `${p.title}\n${p.text}`).join('\n\n') + `\n\n${THUMB_CONSENT_STATEMENT}`;
