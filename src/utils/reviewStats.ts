import { Review } from '../models';

type ReviewKey = 'listingId' | 'experienceId' | 'serviceId';

/**
 * Adds `rating` (average, one decimal) and `reviews` (count) to each offer, from its
 * visible reviews. Offers without a review get rating 0 and reviews 0.
 */
export async function withReviewStats<T extends { _id: any }>(offers: T[], key: ReviewKey): Promise<any[]> {
  if (!offers.length) return [];
  const stats = await Review.aggregate([
    { $match: { [key]: { $in: offers.map((o) => o._id) }, hidden: { $ne: true } } },
    { $group: { _id: `$${key}`, rating: { $avg: '$rating' }, reviews: { $sum: 1 } } },
  ]);
  const byId = new Map(stats.map((s: any) => [String(s._id), { rating: Math.round(s.rating * 10) / 10, reviews: s.reviews }]));
  return offers.map((o: any) => ({
    ...(typeof o.toObject === 'function' ? o.toObject() : o),
    ...(byId.get(String(o._id)) || { rating: 0, reviews: 0 }),
  }));
}
