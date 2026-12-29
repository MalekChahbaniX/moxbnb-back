import { search, suggest } from '../searchController';

const mockOffers: Record<string, any[]> = {
  listing: [
    { _id: 'l1', status: 'PUBLISHED', title: 'Villa avec piscine privée à Hammamet Nord', city: 'Hammamet', type: 'VILLA', category: 'entire_home', price: 450, maxGuests: 8, amenities: ['Piscine privée', 'Wi-Fi'], description: 'Près de la plage.', createdAt: '2026-12-01' },
    { _id: 'l2', status: 'PUBLISHED', title: 'Appartement à Sidi Bou Saïd', city: 'Sidi Bou Saïd', type: 'APARTMENT', category: 'entire_home', price: 220, maxGuests: 4, amenities: ['Terrasse'], description: 'Vue sur le golfe.', createdAt: '2026-12-02' },
  ],
  experience: [
    { _id: 'e1', status: 'PUBLISHED', title: 'Après-midi à la piscine naturelle de Korbous', city: 'Nabeul', category: 'nature', price: 60, maxGuests: 10, description: 'Sources chaudes.', createdAt: '2026-12-03' },
    { _id: 'e2', status: 'PUBLISHED', title: 'Baptême de plongée à Tabarka', city: 'Tabarka', category: 'water-sports', price: 150, maxGuests: 6, description: 'Fonds marins.', createdAt: '2026-12-04' },
  ],
  service: [
    { _id: 's1', status: 'PUBLISHED', title: 'Entretien de piscine pendant votre séjour', city: 'Djerba', category: 'cleaning', price: 80, description: 'Nettoyage du bassin.', createdAt: '2026-12-05' },
  ],
};

// jest.mock is hoisted above this file's code: the factory only calls functions,
// which are hoisted too, and reads mockOffers when a query runs.
function mockChain(rows: any[]) {
  const q: any = { sort: () => q, limit: () => q, populate: () => q, lean: () => q, exec: async () => rows.map((r) => ({ ...r })) };
  return q;
}
function mockFind(kind: string, filter: any) {
  return mockChain(mockOffers[kind].filter((o) =>
    (filter.price?.$lte == null || o.price <= filter.price.$lte) && (filter.maxGuests?.$gte == null || o.maxGuests >= filter.maxGuests.$gte)));
}
jest.mock('../../models', () => ({
  Listing: { find: (f: any) => mockFind('listing', f) },
  Experience: { find: (f: any) => mockFind('experience', f) },
  Service: { find: (f: any) => mockFind('service', f) },
  Review: { aggregate: async () => [] },
}));

const run = async (handler: any, query: any) => {
  let body: any; let status = 0;
  const res: any = { status: (s: number) => { status = s; return res; }, json: (b: any) => { body = b; return res; } };
  await handler({ query } as any, res);
  return { status, body };
};

describe('GET /api/search', () => {
  it('finds "piscine" in listings, experiences and services', async () => {
    const { status, body } = await run(search, { q: 'piscine' });
    expect(status).toBe(200);
    expect(body.data.map((h: any) => h.item._id).sort()).toEqual(['e1', 'l1', 's1']);
    expect(body.counts).toEqual({ all: 3, listing: 1, experience: 1, service: 1 });
    expect(body.data[0].item._id).toBe('l1'); // title + amenity beats title only
  });
  it('filters by kind but keeps the counts of every kind', async () => {
    const { body } = await run(search, { q: 'piscine', type: 'service' });
    expect(body.data.map((h: any) => h.item._id)).toEqual(['s1']);
    expect(body.counts.all).toBe(3);
  });
  it('applies city, price and guest filters', async () => {
    expect((await run(search, { q: 'piscine', city: 'Jerba' })).body.data.map((h: any) => h.item._id)).toEqual(['s1']);
    expect((await run(search, { q: 'piscine', maxPrice: '100' })).body.data.map((h: any) => h.item._id).sort()).toEqual(['e1', 's1']);
    expect((await run(search, { q: 'piscine', guests: '9', type: 'listing' })).body.data).toEqual([]);
  });
  it('falls back to the start of a word, then to part of the query', async () => {
    expect((await run(search, { q: 'pisc' })).body.counts.all).toBe(3);
    const partial = await run(search, { q: 'piscine tozeur' });
    expect(partial.body.partial).toBe(true);
    expect(partial.body.counts.all).toBe(3);
  });
  it('sorts by price', async () => {
    const { body } = await run(search, { q: 'piscine', sort: 'price_asc' });
    expect(body.data.map((h: any) => h.item.price)).toEqual([60, 80, 450]);
  });
  it('rejects a bad sort', async () => {
    expect((await run(search, { sort: 'drop' })).status).toBe(400);
  });
});

describe('GET /api/search/suggest', () => {
  it('suggests offers and places while typing', async () => {
    const { body } = await run(suggest, { q: 'tabar' });
    expect(body.data.offers.map((o: any) => o.id)).toEqual(['e2']);
    expect(body.data.places).toEqual([{ city: 'Tabarka', count: 1 }]);
  });
  it('returns popular searches for an empty query', async () => {
    const { body } = await run(suggest, { q: '' });
    expect(body.data.popular).toContain('Piscine');
  });
});
