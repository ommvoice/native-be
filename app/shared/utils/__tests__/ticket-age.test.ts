import { describe, expect, it } from 'vitest';
import { parseTicketAgeRange, ticketAgeRangesOf, ticketsCoverChildAges } from '../ticket-age';

describe('parseTicketAgeRange', () => {
  it.each([
    ['4-7', { min: 4, max: 7 }],
    ['11-17', { min: 11, max: 17 }],
    ['0-1.9', { min: 0, max: 1.9 }],
    ['3.5-4.5', { min: 3.5, max: 4.5 }],
    ['18+', { min: 18, max: Infinity }],
    ['0-12months', { min: 0, max: 1 }],
    ['0-6 months', { min: 0, max: 0.5 }],
    ['9 months - 6', { min: 0.75, max: 6 }],
  ])('parses %s', (raw, expected) => expect(parseTicketAgeRange(raw)).toEqual(expected));

  it('parses under / < as below that age', () => {
    expect(parseTicketAgeRange('Under 2')!.max).toBeLessThan(2);
    expect(parseTicketAgeRange('<1')!.max).toBeLessThan(1);
  });

  it.each(['Below 90cm', 'Over 90cm', '65+, Students', '1 adult, 2 children', '', null])('rejects %s', (raw) =>
    expect(parseTicketAgeRange(raw)).toBeNull(),
  );
});

describe('ticketAgeRangesOf', () => {
  it('ignores concession and group definitions', () => {
    expect(ticketAgeRangesOf({
      ticketVariantDefinitionFixedChild: '3-15',
      ticketVariantDefinitionConcession: '65+, Students',
      ticketVariantDefinitionGroup: '2A + 2C',
    })).toEqual([{ min: 3, max: 15 }]);
  });
  it('returns null when nothing is set', () => expect(ticketAgeRangesOf({})).toBeNull());
  it('returns null (skip the check) when a definition is not an age', () =>
    expect(ticketAgeRangesOf({ ticketVariantDefinitionBaby: 'Below 90cm', ticketVariantDefinitionAdult: '18+' })).toBeNull());
});

describe('ticketsCoverChildAges', () => {
  const youthClimbing = { ticketVariantDefinitionOlderChild: '11-17' };
  const teenSpin = { ticketVariantDefinitionOlderChild: '11-16' };

  it('drops Teen Virtual Spin (11-16) for 8, 9 and 10 year olds, keeps it for 11+', () => {
    for (const age of [8, 9, 10]) expect(ticketsCoverChildAges('club', teenSpin, [age])).toBe(false);
    for (const age of [11, 13, 16]) expect(ticketsCoverChildAges('club', teenSpin, [age])).toBe(true);
  });

  it('drops Youth Climbing Club (11-17) for the test family aged 5 and 8', () =>
    expect(ticketsCoverChildAges('club', youthClimbing, [5, 8])).toBe(false));

  it('needs every child covered, by any variant', () => {
    const club = { ticketVariantDefinitionYoungChild: '4-7', ticketVariantDefinitionOlderChild: '8-13' };
    expect(ticketsCoverChildAges('club', club, [5, 8])).toBe(true);
    expect(ticketsCoverChildAges('club', club, [5, 15])).toBe(false);
  });

  it('venues: younger than every ticket = free entry (kept); older than every ticket = dropped', () => {
    const venue = { ticketVariantDefinitionFixedChild: '3-15', ticketVariantDefinitionAdult: '16+' };
    expect(ticketsCoverChildAges('venue', venue, [1])).toBe(true);
    const childOnly = { ticketVariantDefinitionFixedChild: '3-15' };
    expect(ticketsCoverChildAges('venue', childOnly, [17])).toBe(false);
  });

  it('clubs/events: younger than every ticket is dropped', () =>
    expect(ticketsCoverChildAges('club', { ticketVariantDefinitionFixedChild: '3-15' }, [2])).toBe(false));

  it('no ticket definitions, routes, or no children → no ticket check', () => {
    expect(ticketsCoverChildAges('club', {}, [9])).toBe(true);
    expect(ticketsCoverChildAges('route', teenSpin, [9])).toBe(true);
    expect(ticketsCoverChildAges('club', teenSpin, [])).toBe(true);
  });
});
