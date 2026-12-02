import { describe, expect, it } from 'vitest';
import { isPilotPostcode } from '../pilot-area';

describe('isPilotPostcode', () => {
  it.each(['EX5 6PB', 'ex5 6pb', 'EX56PB', 'PL1 1AA', 'pl21 0aa', 'TQ1 2AB', ' tq12 4xx ', 'EX10 8AA'])(
    'accepts pilot postcode %s',
    (postcode) => expect(isPilotPostcode(postcode)).toBe(true),
  );

  it.each(['TN4 8PD', 'BS1 4DJ', 'E1 6AN', 'SW1A 1AA', 'TA1 1AA', 'EXX1 1AA', 'P1 1AA', '', 'EX'])(
    'rejects %s',
    (postcode) => expect(isPilotPostcode(postcode)).toBe(false),
  );
});
