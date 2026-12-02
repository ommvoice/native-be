import { beforeEach, describe, expect, it, vi } from 'vitest';

// Saved (wishlist) items whose opportunity has been deactivated must not come back from
// GET /wishlists/{id}/items — see WishlistService.getEnrichedItems.

const wishlists = vi.hoisted(() => ({ getById: vi.fn(), listItems: vi.fn() }));
// The opportunity tables, as getEnrichedPayloads sees them.
const table = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const getEnrichedPayloads = vi.hoisted(() => vi.fn());

vi.mock('../../repositories/wishlist.repository', () => ({ WishlistRepository: vi.fn(function () { return wishlists; }) }));
vi.mock('../../repositories/child.repository', () => ({ ChildRepository: vi.fn(function () { return {}; }) }));
vi.mock('../../repositories/recommendation-v2.repository', () => ({
  RecommendationV2Repository: vi.fn(function () { return { getEnrichedPayloads }; }),
}));
// Card formatting isn't under test — keep just enough to identify each card.
vi.mock('../../shared/utils/formatter/recommendation-formatter', () => ({
  toOpportunity: (p: Record<string, unknown>) => ({ id: p.id, opp_type: p.opportunityType }),
}));
// The deploy-time list (normally generated from the opportunity assets).
vi.mock('../../shared/assets/inactive-opportunities.generated', () => ({
  INACTIVE_OPPORTUNITY_KEYS: ['venue#closed_in_data', 'club#closed_club'],
}));

import { WishlistService } from '../wishlist.service';

const ME = 'parent-A';
const item = (type: 'venue' | 'event' | 'club' | 'route', id: string) => ({
  id: `w1#${type}#${id}`,
  wishlistId: 'w1',
  opportunityVenueId: type === 'venue' ? id : null,
  opportunityEventId: type === 'event' ? id : null,
  opportunityClubId: type === 'club' ? id : null,
  opportunityRouteId: type === 'route' ? id : null,
  createdAt: '2026-11-01T00:00:00.000Z',
});

beforeEach(() => {
  vi.clearAllMocks();
  table.clear();
  wishlists.getById.mockResolvedValue({ id: 'w1', parentId: ME });
  getEnrichedPayloads.mockImplementation(async (refs: { type: string; id: string }[]) => {
    const out = new Map<string, Record<string, unknown>>();
    for (const r of refs) {
      const row = table.get(`${r.type}#${r.id}`);
      if (row) out.set(`${r.type}#${r.id}`, { ...row, opportunityType: r.type });
    }
    return out;
  });
});

describe('WishlistService.getEnrichedItems — inactive opportunities are hidden', () => {
  it('keeps live items, drops deploy-list, active:false and missing ones', async () => {
    table.set('venue#live_venue', { id: 'live_venue', active: true });
    table.set('event#live_event', { id: 'live_event' });                  // no flag → live
    table.set('venue#closed_in_data', { id: 'closed_in_data', active: true }); // on the deploy list
    table.set('club#flagged_in_table', { id: 'flagged_in_table', active: false }); // admin-tool REMOVE, not reseeded
    // route#gone: saved, but no longer in the table at all
    wishlists.listItems.mockResolvedValue([
      item('venue', 'live_venue'),
      item('venue', 'closed_in_data'),
      item('club', 'flagged_in_table'),
      item('route', 'gone'),
      item('event', 'live_event'),
    ]);

    const cards = await new WishlistService().getEnrichedItems('w1', ME);

    expect(cards.map((c) => c.id)).toEqual(['live_venue', 'live_event']);
  });

  it('never looks up opportunities on the deploy list', async () => {
    wishlists.listItems.mockResolvedValue([item('venue', 'closed_in_data'), item('club', 'closed_club')]);

    const cards = await new WishlistService().getEnrichedItems('w1', ME);

    expect(cards).toEqual([]);
    expect(getEnrichedPayloads).toHaveBeenCalledWith([]);
  });

  it('only matches the same type — a venue id on the list does not hide an event with that id', async () => {
    table.set('event#closed_in_data', { id: 'closed_in_data', active: true });
    wishlists.listItems.mockResolvedValue([item('event', 'closed_in_data')]);

    const cards = await new WishlistService().getEnrichedItems('w1', ME);

    expect(cards.map((c) => c.id)).toEqual(['closed_in_data']);
  });

  it("still refuses another family's wishlist", async () => {
    wishlists.getById.mockResolvedValue({ id: 'w1', parentId: 'parent-B' });
    await expect(new WishlistService().getEnrichedItems('w1', ME)).rejects.toMatchObject({ statusCode: 404 });
  });
});
