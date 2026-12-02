// Pilot area rules for sign-up. The app runs the same checks (native-fe-v0
// src/lib/constants/pilotArea.ts) so people see the message before submitting. These are the real
// gate, so an older app build or a direct API call can't get around them.

/** Postcode areas in the pilot: postcodes must start with one of these (any case, spaces ignored). */
export const PILOT_POSTCODE_AREAS = ['EX', 'PL', 'TQ'] as const;

/** "How long have you lived in Devon?" answers, as stored on the parent record. */
export const DEVON_RESIDENCY_VALUES = [
  'not_in_devon',
  'arriving_soon',
  'less_than_6_months',
  '6_to_12_months',
  '1_to_3_years',
  '3_plus_years',
] as const;
export type DevonResidency = (typeof DEVON_RESIDENCY_VALUES)[number];

/** Message shown when someone outside the pilot tries to sign up (same as the app's). */
export const OUTSIDE_PILOT_MESSAGE = "We're sorry, you're a bit too early. Right now we're only trialling the App in Devon.";

/** True when the postcode is in a pilot area: the letters before the first digit are EX, PL or TQ. */
export const isPilotPostcode = (postCode: string): boolean => {
  const area = postCode.replace(/\s+/g, '').toUpperCase().match(/^([A-Z]{1,2})\d/)?.[1];
  return !!area && (PILOT_POSTCODE_AREAS as readonly string[]).includes(area);
};
