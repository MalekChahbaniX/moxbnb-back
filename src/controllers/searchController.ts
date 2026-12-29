import { Request, Response } from 'express';
import Joi from 'joi';
import { Experience, Listing, Review, Service } from '../models';
import { ApiResponse } from '../types';
import { matchesPlace, normalizeText, OfferKind, parseQuery, scoreOffer, SearchMatch, suggestionWords } from '../utils/smartSearch';

export const searchQuerySchema = Joi.object({
  q: Joi.string().allow('').max(100),
  type: Joi.string().valid('all', 'listing', 'experience', 'service'),
  city: Joi.string().allow('').max(100),
  minPrice: Joi.number().min(0),
  maxPrice: Joi.number().min(0),
  guests: Joi.number().integer().min(1).max(100),
  sort: Joi.string().valid('relevance', 'price_asc', 'price_desc', 'rating', 'newest'),
  page: Joi.number().integer().min(1),
  limit: Joi.number().integer().min(1).max(50),
});

/** Published offers are read once per request; matching and ranking happen in Node. */
const MAX_CANDIDATES = 1000;

interface Hit {
  kind: OfferKind;
  score: number;
  matchedTerms: number;
  matches: SearchMatch[];
  item: any;
}

const SOURCES = {
  listing: { model: Listing as any, owner: 'hostId', reviewKey: 'listingId', hasGuests: true },
  experience: { model: Experience as any, owner: 'providerId', reviewKey: 'experienceId', hasGuests: true },
  service: { model: Service as any, owner: 'providerId', reviewKey: 'serviceId', hasGuests: false },
} as const;

async function candidates(kind: OfferKind, q: { minPrice?: number; maxPrice?: number; guests?: number }) {
  const src = SOURCES[kind];
  const filter: any = { status: 'PUBLISHED' };
  if (q.minPrice != null || q.maxPrice != null) {
    filter.price = {};
    if (q.minPrice != null) filter.price.$gte = q.minPrice;
    if (q.maxPrice != null) filter.price.$lte = q.maxPrice;
  }
  if (q.guests && src.hasGuests) filter.maxGuests = { $gte: q.guests };
  return src.model
    .find(filter)
    .sort({ isFeatured: -1, createdAt: -1 })
    .limit(MAX_CANDIDATES)
    .populate(src.owner, 'firstName lastName avatar')
    .lean()
    .exec();
}

async function withRatings(hits: Hit[]): Promise<void> {
  for (const kind of Object.keys(SOURCES) as OfferKind[]) {
    const ofKind = hits.filter((h) => h.kind === kind);
    if (!ofKind.length) continue;
    const key = SOURCES[kind].reviewKey;
    const stats = await Review.aggregate([
      { $match: { [key]: { $in: ofKind.map((h) => h.item._id) }, hidden: { $ne: true } } },
      { $group: { _id: `$${key}`, rating: { $avg: '$rating' }, reviews: { $sum: 1 } } },
    ]);
    const byId = new Map(stats.map((s: any) => [String(s._id), s]));
    for (const h of ofKind) {
      const s: any = byId.get(String(h.item._id));
      h.item.rating = s ? Math.round(s.rating * 10) / 10 : 0;
      h.item.reviews = s ? s.reviews : 0;
    }
  }
}

function sortHits(hits: Hit[], sort: string): Hit[] {
  const by: Record<string, (a: Hit, b: Hit) => number> = {
    price_asc: (a, b) => (a.item.price ?? 0) - (b.item.price ?? 0),
    price_desc: (a, b) => (b.item.price ?? 0) - (a.item.price ?? 0),
    rating: (a, b) => (b.item.rating ?? 0) - (a.item.rating ?? 0) || (b.item.reviews ?? 0) - (a.item.reviews ?? 0),
    newest: (a, b) => new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime(),
    relevance: (a, b) => b.score - a.score || new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime(),
  };
  return hits.sort(by[sort] || by.relevance);
}

/**
 * GET /api/search?q=piscine&type=all&city=&minPrice=&maxPrice=&guests=&sort=relevance&page=1&limit=20
 *
 * One search over listings, experiences and services. Each result says which kind
 * it is and why it matched (for example the amenity "Piscine privée").
 */
export const search = async (req: Request, res: Response): Promise<void> => {
  try {
    const { value, error } = searchQuerySchema.validate(req.query, { stripUnknown: true, convert: true });
    if (error) {
      res.status(400).json({ success: false, error: error.message } as ApiResponse);
      return;
    }
    const { q = '', type = 'all', city = '', minPrice, maxPrice, guests, sort = 'relevance', page = 1, limit = 20 } = value;
    const terms = parseQuery(q);
    const kinds: OfferKind[] = type === 'all' ? ['listing', 'experience', 'service'] : [type];

    const pool: Array<{ kind: OfferKind; offer: any }> = [];
    for (const kind of (['listing', 'experience', 'service'] as OfferKind[])) {
      for (const offer of await candidates(kind, { minPrice, maxPrice, guests })) {
        if (!city || matchesPlace(offer, city)) pool.push({ kind, offer });
      }
    }
    const score = (prefix: boolean): Hit[] => pool
      .map(({ kind, offer }) => ({ kind, ...scoreOffer(kind, offer, terms, prefix), item: offer }))
      .filter((h) => !terms.length || h.score > 0);
    // Whole words first; if nothing matches, accept the start of a word ("pisc").
    let all = score(false);
    if (terms.length && all.length === 0) all = score(true);

    // Every word must match. If nothing does, show what matches part of the query.
    let hits = terms.length ? all.filter((h) => h.matchedTerms === terms.length) : all;
    const partial = terms.length > 1 && hits.length === 0 && all.length > 0;
    if (partial) hits = all;

    const counts = {
      all: hits.length,
      listing: hits.filter((h) => h.kind === 'listing').length,
      experience: hits.filter((h) => h.kind === 'experience').length,
      service: hits.filter((h) => h.kind === 'service').length,
    };
    hits = hits.filter((h) => kinds.includes(h.kind));
    if (sort === 'rating') await withRatings(hits);
    sortHits(hits, sort);

    const total = hits.length;
    const start = (page - 1) * limit;
    const pageHits = hits.slice(start, start + limit);
    if (sort !== 'rating') await withRatings(pageHits);

    res.status(200).json({
      success: true,
      data: pageHits.map((h) => ({ kind: h.kind, score: Math.round(h.score * 10) / 10, matches: h.matches, item: h.item })),
      counts,
      partial,
      terms: terms.map((t) => t.text),
      pagination: { page, limit, total, pages: Math.ceil(total / limit), hasNext: start + limit < total, hasPrev: page > 1 },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Search failed' } as ApiResponse);
  }
};

/**
 * GET /api/search/suggest?q=pisc
 * Suggestions while typing: matching offers (title, city, photo) and places.
 */
export const suggest = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
    const terms = parseQuery(q);
    if (!terms.length) {
      res.status(200).json({ success: true, data: { offers: [], places: [], popular: suggestionWords() } });
      return;
    }
    const offers: Array<{ kind: OfferKind; score: number; item: any }> = [];
    const places = new Map<string, number>();
    for (const kind of (['listing', 'experience', 'service'] as OfferKind[])) {
      for (const offer of await candidates(kind, {})) {
        const scored = scoreOffer(kind, offer, terms, true);
        if (scored.matchedTerms !== terms.length) continue;
        offers.push({ kind, score: scored.score, item: offer });
        if (offer.city && terms.some((t) => t.forms.some((f) => normalizeText(offer.city).startsWith(f)))) {
          places.set(offer.city, (places.get(offer.city) || 0) + 1);
        }
      }
    }
    offers.sort((a, b) => b.score - a.score);
    res.status(200).json({
      success: true,
      data: {
        offers: offers.slice(0, 6).map(({ kind, item }) => ({
          kind, id: String(item._id), title: item.title, city: item.city, price: item.price, currency: item.currency,
          image: Array.isArray(item.images) ? item.images[0] : undefined,
        })),
        places: Array.from(places.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([city, count]) => ({ city, count })),
        total: offers.length,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Suggest failed' } as ApiResponse);
  }
};
