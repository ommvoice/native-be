import { INACTIVE_OPPORTUNITY_KEYS } from '../assets/inactive-opportunities.generated';
import { opportunityRefKey, type OpportunityRefType } from './opportunity-ref';

/**
 * Opportunities deactivated in the data (`active: false`), as "{type}#{id}" keys. The list is
 * written at deploy time by cdk/lib/utils/inactive-opportunities.ts from the opportunity assets and
 * bundled into each Lambda — see that file.
 */
const INACTIVE_KEYS: ReadonlySet<string> = new Set(INACTIVE_OPPORTUNITY_KEYS);

export function isInactiveOpportunity(type: OpportunityRefType, id: string): boolean {
  return INACTIVE_KEYS.has(opportunityRefKey(type, id));
}
