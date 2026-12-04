// Ticket-age check, the second layer of the recommendation age rule.
//
// Age suitability bands are broad: Teen Virtual Spin ticks "8-12" and "13+", but its only ticket is
// "11-16", so a 9-year-old can't actually book it. An activity is now kept only when, for every child
// being considered, at least one ticket variant definition covers that child's age.
//
//  - Only these definitions count: Baby, YoungChild, OlderChild, FixedChild and Adult. Concession
//    ("65+, Students") and Group ("1 adult, 2 children") aren't age ranges.
//  - No age-range definitions at all (free / untickted / not filled in) → no ticket check.
//  - Any counted definition that isn't an age range ("Below 90cm", heights, free text) → no ticket
//    check for that activity, rather than guessing.
//  - Venues: a child younger than every ticket range counts as covered. Venues price like "child
//    3-15, under 3s free", so a missing infant ticket means free entry, not "can't come". A child
//    older than every range is still excluded. Clubs and events are strict both ways.
//  - Ages are whole years. A range covers a child when it overlaps that year of age ([age, age+1)), so
//    "3.5-4.5" covers a 3- and a 4-year-old, while "11-17" doesn't cover a 10-year-old.

export interface TicketAgeRange {
  min: number; // years, inclusive
  max: number; // years, inclusive (Infinity for "18+")
}

/** Ticket variant definitions that describe ages, by the suffix on `ticketVariantDefinition<Suffix>`. */
const AGE_DEFINITION_KEYS = ['Baby', 'YoungChild', 'OlderChild', 'FixedChild', 'Adult'] as const;

const NUM = '(\\d+(?:\\.\\d+)?)';
const MONTHS = '\\s*(?:months?|mths?|m)';

/** One definition → an age range, or null when it isn't one (heights, free text). */
export function parseTicketAgeRange(raw: unknown): TicketAgeRange | null {
  if (raw === null || raw === undefined) return null;
  const t = String(raw).toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  let m: RegExpMatchArray | null;

  // "0-12months", "0-6 months"
  if ((m = t.match(new RegExp(`^${NUM}\\s*-\\s*${NUM}${MONTHS}$`)))) return { min: +m[1]! / 12, max: +m[2]! / 12 };
  // "9 months - 6" (months to years)
  if ((m = t.match(new RegExp(`^${NUM}${MONTHS}\\s*-\\s*${NUM}(?:\\s*(?:years?|yrs?))?$`)))) return { min: +m[1]! / 12, max: +m[2]! };
  // "4-7", "0-1.9", "11-17 years"
  if ((m = t.match(new RegExp(`^${NUM}\\s*-\\s*${NUM}(?:\\s*(?:years?|yrs?))?$`)))) return { min: +m[1]!, max: +m[2]! };
  // "18+", "16 +"
  if ((m = t.match(new RegExp(`^${NUM}\\s*\\+(?:\\s*(?:years?|yrs?))?$`)))) return { min: +m[1]!, max: Infinity };
  // "<1", "under 2", "under 2s"
  if ((m = t.match(new RegExp(`^(?:<|under)\\s*${NUM}(?:\\s*'?s)?(?:\\s*(?:years?|yrs?))?$`)))) return { min: 0, max: +m[1]! - 1e-6 };
  return null;
}

/** The record's age ranges, or null when there's nothing to check (none set, or any isn't an age). */
export function ticketAgeRangesOf(record: Record<string, unknown> | null | undefined): TicketAgeRange[] | null {
  if (!record) return null;
  const ranges: TicketAgeRange[] = [];
  for (const key of AGE_DEFINITION_KEYS) {
    const raw = record[`ticketVariantDefinition${key}`];
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const range = parseTicketAgeRange(raw);
    if (!range) return null; // a non-age definition: don't guess, skip the ticket check
    ranges.push(range);
  }
  return ranges.length > 0 ? ranges : null;
}

const covers = (r: TicketAgeRange, age: number) => age <= r.max && age + 1 > r.min;

/** True when every child age has a ticket that covers it (see the rules at the top of this file). */
export function ticketsCoverChildAges(
  type: 'venue' | 'event' | 'club' | 'route',
  record: Record<string, unknown> | null | undefined,
  childAges: number[],
): boolean {
  if (type === 'route' || childAges.length === 0) return true;
  const ranges = ticketAgeRangesOf(record);
  if (!ranges) return true;
  const youngestTicketAge = Math.min(...ranges.map((r) => r.min));
  return childAges.every(
    (age) => ranges.some((r) => covers(r, age)) || (type === 'venue' && age + 1 <= youngestTicketAge),
  );
}
