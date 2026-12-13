import Joi from 'joi';
import { getPlatformSettings, updatePlatformSettings } from '../utils/platformSettings';
import { pushEnabled } from '../services/pushService';
import { Request, Response } from 'express';
import { Listing } from '../models/Listing';
import { Service } from '../models/Service';
import { Experience } from '../models/Experience';
import { User } from '../models/User';
import { Booking } from '../models/Booking';
import { Review } from '../models/Review';

/*
 * Admin moderation.
 *
 * Offers have the statuses defined in their models (DRAFT, PUBLISHED, ...).
 * The admin dashboard speaks in moderation terms, so they are mapped:
 *   pending  <-> DRAFT       (not visible to clients yet)
 *   approved <-> PUBLISHED   (RENTED too for listings)
 *   rejected <-> SUSPENDED / UNAVAILABLE / CANCELLED / ARCHIVED
 * Approving publishes the offer; rejecting takes it offline.
 */

type OfferKind = 'listing' | 'service' | 'experience';

const OFFERS = {
  listing: { model: Listing as any, owner: 'hostId', rejected: 'SUSPENDED', rejectedStatuses: ['SUSPENDED', 'ARCHIVED'], approvedStatuses: ['PUBLISHED', 'RENTED'], label: 'Listing' },
  service: { model: Service as any, owner: 'providerId', rejected: 'UNAVAILABLE', rejectedStatuses: ['UNAVAILABLE', 'ARCHIVED'], approvedStatuses: ['PUBLISHED'], label: 'Service' },
  experience: { model: Experience as any, owner: 'providerId', rejected: 'CANCELLED', rejectedStatuses: ['CANCELLED', 'ARCHIVED'], approvedStatuses: ['PUBLISHED'], label: 'Experience' },
} as const;

const OWNER_FIELDS = 'firstName lastName email phone avatar';

const fullName = (u: any) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() : '');

function toModerationStatus(kind: OfferKind, status: string): string {
  const cfg = OFFERS[kind];
  if (status === 'DRAFT') return 'pending';
  if ((cfg.approvedStatuses as readonly string[]).includes(status)) return 'approved';
  if ((cfg.rejectedStatuses as readonly string[]).includes(status)) return 'rejected';
  return String(status || '').toLowerCase();
}

function statusFilter(kind: OfferKind, value: unknown): any {
  const v = String(value || '').toLowerCase();
  if (!v || v === 'all') return undefined;
  if (v === 'pending') return 'DRAFT';
  if (v === 'approved') return { $in: OFFERS[kind].approvedStatuses };
  if (v === 'rejected') return { $in: OFFERS[kind].rejectedStatuses };
  return String(value).toUpperCase();
}

function toAdminOffer(kind: OfferKind, doc: any) {
  const ownerDoc = doc?.[OFFERS[kind].owner];
  const owner = ownerDoc && typeof ownerDoc === 'object'
    ? { id: String(ownerDoc._id), name: fullName(ownerDoc) || ownerDoc.email || '', email: ownerDoc.email || '', phone: ownerDoc.phone || '' }
    : null;
  return {
    ...doc,
    id: String(doc._id),
    rawStatus: doc.status,
    status: toModerationStatus(kind, doc.status),
    // Listings and services pages read `host` / `provider` objects,
    // the experiences page reads `host` as a plain name.
    host: kind === 'experience' ? owner?.name || '' : owner,
    provider: owner,
    image: doc.images?.[0],
  };
}

const pageParams = (req: Request) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
  return { page, limit, skip: (page - 1) * limit };
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const listOffers = (kind: OfferKind, onlyPending = false) => async (req: Request, res: Response) => {
  try {
    const cfg = OFFERS[kind];
    const { page, limit, skip } = pageParams(req);
    const filter: any = {};
    const status = onlyPending ? 'DRAFT' : statusFilter(kind, req.query.status);
    if (status) filter.status = status;
    if (req.query.search) {
      const regex = { $regex: escapeRegex(String(req.query.search)), $options: 'i' };
      const owners = await User.find({ $or: [{ firstName: regex }, { lastName: regex }, { email: regex }] }).select('_id').lean();
      filter.$or = [{ title: regex }, { city: regex }, { [cfg.owner]: { $in: owners.map((o: any) => o._id) } }];
    }
    const [items, total] = await Promise.all([
      cfg.model.find(filter).populate(cfg.owner, OWNER_FIELDS).sort('-createdAt').skip(skip).limit(limit).lean(),
      cfg.model.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: items.map((item: any) => toAdminOffer(kind, item)),
      pagination: { total, page, limit, pages: Math.ceil(total / limit) },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const offerDetails = (kind: OfferKind) => async (req: Request, res: Response) => {
  try {
    const cfg = OFFERS[kind];
    const item = await cfg.model.findById(req.params.id).populate(cfg.owner, OWNER_FIELDS).lean();
    if (!item) return res.status(404).json({ success: false, message: `${cfg.label} not found` });
    res.json({ success: true, data: toAdminOffer(kind, item) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const moderateOffer = (kind: OfferKind, decision: 'approve' | 'reject') => async (req: Request, res: Response) => {
  try {
    const cfg = OFFERS[kind];
    const update: any = decision === 'approve'
      ? { $set: { status: 'PUBLISHED' }, $unset: { rejectionReason: 1 } }
      : { $set: { status: cfg.rejected, rejectionReason: String(req.body?.reason || '').slice(0, 500) } };
    const item = await cfg.model
      .findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true })
      .populate(cfg.owner, OWNER_FIELDS)
      .lean();
    if (!item) return res.status(404).json({ success: false, message: `${cfg.label} not found` });
    res.json({
      success: true,
      data: toAdminOffer(kind, item),
      message: decision === 'approve' ? `${cfg.label} approved` : `${cfg.label} rejected`,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==================== LISTINGS ====================
export const getAllListings = listOffers('listing');
export const getPendingListings = listOffers('listing', true);
export const getListingDetails = offerDetails('listing');
export const approveListing = moderateOffer('listing', 'approve');
export const rejectListing = moderateOffer('listing', 'reject');

// ==================== SERVICES ====================
export const getAllServices = listOffers('service');
export const getPendingServices = listOffers('service', true);
export const getServiceDetails = offerDetails('service');
export const approveService = moderateOffer('service', 'approve');
export const rejectService = moderateOffer('service', 'reject');

// ==================== EXPERIENCES ====================
export const getAllExperiences = listOffers('experience');
export const getPendingExperiences = listOffers('experience', true);
export const getExperienceDetails = offerDetails('experience');
export const approveExperience = moderateOffer('experience', 'approve');
export const rejectExperience = moderateOffer('experience', 'reject');

// ==================== USERS ====================
// The dashboard uses lowercase roles and an active/banned status; the
// database stores uppercase roles and an `isActive` flag.

const ROLE_FROM_DASHBOARD: Record<string, string> = {
  user: 'CLIENT', client: 'CLIENT', guest: 'GUEST', host: 'HOST', provider: 'PROVIDER', admin: 'ADMIN',
};

function toAdminUser(user: any) {
  return {
    ...user,
    id: String(user._id),
    name: fullName(user) || user.email,
    role: String(user.role || '').toLowerCase(),
    status: user.isActive === false ? 'banned' : 'active',
  };
}

export const getAllUsers = async (req: Request, res: Response) => {
  try {
    const { page, limit, skip } = pageParams(req);
    const filter: any = { deletedAt: null };
    const role = ROLE_FROM_DASHBOARD[String(req.query.role || '').toLowerCase()];
    if (role) filter.role = role;
    const status = String(req.query.status || '').toLowerCase();
    if (status === 'banned') filter.isActive = false;
    if (status === 'active') filter.isActive = true;
    if (req.query.search) {
      const regex = { $regex: escapeRegex(String(req.query.search)), $options: 'i' };
      filter.$or = [{ firstName: regex }, { lastName: regex }, { email: regex }];
    }
    const [users, total] = await Promise.all([
      User.find(filter).select('-password').sort('-createdAt').skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: users.map(toAdminUser),
      pagination: { total, page, limit, pages: Math.ceil(total / limit) },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getUserDetails = async (req: Request, res: Response) => {
  try {
    const user = await User.findById(req.params.id).select('-password').lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const [listingsCount, servicesCount, experiencesCount, bookingsCount] = await Promise.all([
      Listing.countDocuments({ hostId: user._id }),
      Service.countDocuments({ providerId: user._id }),
      Experience.countDocuments({ providerId: user._id }),
      Booking.countDocuments({ userId: user._id }),
    ]);
    res.json({
      success: true,
      data: { ...toAdminUser(user), listingsCount, servicesCount, experiencesCount, bookingsCount },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const setUserActive = (active: boolean) => async (req: Request, res: Response) => {
  try {
    if (!active && String((req as any).user?._id) === String(req.params.id)) {
      return res.status(400).json({ success: false, message: 'You cannot ban your own account' });
    }
    const target = await User.findById(req.params.id).select('role');
    if (!target) return res.status(404).json({ success: false, message: 'User not found' });
    if (!active && target.role === 'ADMIN') {
      return res.status(400).json({ success: false, message: 'An admin account cannot be banned' });
    }
    // A banned user (isActive=false) is refused by the auth middleware on every request.
    const user = await User.findByIdAndUpdate(req.params.id, { $set: { isActive: active } }, { new: true })
      .select('-password')
      .lean();
    res.json({ success: true, data: toAdminUser(user), message: active ? 'User unbanned' : 'User banned' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const banUser = setUserActive(false);
export const unbanUser = setUserActive(true);

export const updateUserRole = async (req: Request, res: Response) => {
  try {
    const role = ROLE_FROM_DASHBOARD[String(req.body?.role || '').toLowerCase()];
    if (!role) {
      return res.status(400).json({ success: false, message: 'Invalid role' });
    }
    if (String((req as any).user?._id) === String(req.params.id) && role !== 'ADMIN') {
      return res.status(400).json({ success: false, message: 'You cannot remove your own admin role' });
    }
    const user = await User.findByIdAndUpdate(req.params.id, { $set: { role } }, { new: true, runValidators: true })
      .select('-password')
      .lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, data: toAdminUser(user), message: 'User role updated' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==================== REVIEWS ====================
// Users report reviews (POST /api/reviews/:id/report). The admin keeps them
// (approve) or hides them from every public page and rating (reject).

function toAdminReview(review: any) {
  const item = review.listingId || review.experienceId || review.serviceId || {};
  const reports = review.reports || [];
  return {
    id: String(review._id),
    _id: String(review._id),
    rating: review.rating,
    reviewText: review.comment || '',
    reviewerName: fullName(review.userId) || 'Client',
    reviewerEmail: review.userId?.email || '',
    itemTitle: item.title || '',
    itemType: review.listingId ? 'listing' : review.experienceId ? 'experience' : 'service',
    createdAt: review.createdAt,
    isFlagged: !!review.flagged,
    flagCount: reports.length,
    flagReason: reports.map((r: any) => r.reason).filter(Boolean).join(' · '),
    rejectionReason: review.moderationReason || '',
    status: review.flagged ? 'pending' : review.moderationStatus === 'REJECTED' ? 'rejected' : 'approved',
  };
}

export const getFlaggedReviews = async (req: Request, res: Response) => {
  try {
    const { page, limit, skip } = pageParams(req);
    const status = String(req.query.status || 'pending').toLowerCase();
    const filter: any = status === 'all'
      ? { $or: [{ flagged: true }, { moderationStatus: { $exists: true } }] }
      : status === 'approved'
        ? { moderationStatus: 'APPROVED' }
        : status === 'rejected'
          ? { moderationStatus: 'REJECTED' }
          : { flagged: true };
    const [reviews, total] = await Promise.all([
      Review.find(filter)
        .populate('userId', 'firstName lastName email')
        .populate('listingId', 'title')
        .populate('experienceId', 'title')
        .populate('serviceId', 'title')
        .sort('-updatedAt')
        .skip(skip)
        .limit(limit)
        .lean(),
      Review.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: reviews.map(toAdminReview),
      pagination: { total, page, limit, pages: Math.ceil(total / limit) },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const moderateReview = (decision: 'APPROVED' | 'REJECTED') => async (req: Request, res: Response) => {
  try {
    const review = await Review.findByIdAndUpdate(
      req.params.id,
      { $set: {
        flagged: false,
        moderationStatus: decision,
        hidden: decision === 'REJECTED',
        moderationReason: decision === 'REJECTED' ? String(req.body?.reason || '').slice(0, 500) : '',
      } },
      { new: true }
    )
      .populate('userId', 'firstName lastName email')
      .populate('listingId', 'title')
      .populate('experienceId', 'title')
      .populate('serviceId', 'title')
      .lean();
    if (!review) return res.status(404).json({ success: false, message: 'Review not found' });
    res.json({ success: true, data: toAdminReview(review), message: decision === 'APPROVED' ? 'Review kept' : 'Review hidden' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const approveReview = moderateReview('APPROVED');
export const rejectReview = moderateReview('REJECTED');

// ==================== STATISTICS ====================
// Revenue = bookings that were actually paid.
const PAID = { paymentStatus: 'COMPLETED' };

const sumRevenue = async (match: any = {}) =>
  (await Booking.aggregate([{ $match: { ...PAID, ...match } }, { $group: { _id: null, total: { $sum: '$totalPrice' } } }]))[0]?.total || 0;

export const getPlatformOverview = async (req: Request, res: Response) => {
  try {
    const [totalUsers, totalListings, activeListings, pendingListings, totalBookings, totalRevenue] = await Promise.all([
      User.countDocuments({ deletedAt: null }),
      Listing.countDocuments(),
      Listing.countDocuments({ status: 'PUBLISHED' }),
      Listing.countDocuments({ status: 'DRAFT' }),
      Booking.countDocuments(),
      sumRevenue(),
    ]);
    res.json({
      success: true,
      data: { totalUsers, totalListings, activeListings, pendingListings, totalBookings, totalRevenue }
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getRevenueStats = async (req: Request, res: Response) => {
  try {
    const monthlyRevenue = await Booking.aggregate([
      { $match: PAID },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
          revenue: { $sum: '$totalPrice' },
          bookings: { $sum: 1 }
        }
      },
      { $sort: { _id: -1 } },
      { $limit: 12 }
    ]);
    res.json({ success: true, data: monthlyRevenue });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getUserStats = async (req: Request, res: Response) => {
  try {
    const stats = await User.aggregate([
      { $match: { deletedAt: null } },
      { $group: { _id: { $toLower: '$role' }, count: { $sum: 1 } } }
    ]);
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const mapBookingToAdminResponse = (booking: any) => {
  const user = booking.userId || booking.user || {};
  const item = booking.listingId || booking.experienceId || booking.serviceId || {};

  const itemTitle = item.title || item.name || 'Titre inconnu';
  const type = booking.type ||
    (booking.listingId ? 'PROPERTY' : booking.experienceId ? 'EXPERIENCE' : booking.serviceId ? 'SERVICE' : 'PROPERTY');

  return {
    id: booking._id?.toString() || booking.id,
    user: user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Client inconnu',
    userEmail: user.email || '—',
    status: booking.status,
    type,
    itemTitle,
    guests: booking.guests,
    totalPrice: booking.totalPrice,
    currency: booking.currency,
    checkIn: booking.checkIn ? booking.checkIn.toISOString().split('T')[0] : null,
    checkOut: booking.checkOut ? booking.checkOut.toISOString().split('T')[0] : null,
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
    paymentStatus: booking.paymentStatus,
    booking
  };
};

export const getAllReservations = async (req: Request, res: Response) => {
  try {
    const { status, page = 1, limit = 10 } = req.query;
    const skip = (Number(page) - 1) * Number(limit);

    const filter: any = {};
    if (status) filter.status = String(status).toUpperCase();

    const bookings = await Booking.find(filter)
      .populate('userId', 'firstName lastName email')
      .populate('listingId', 'title')
      .populate('experienceId', 'title')
      .populate('serviceId', 'title')
      .sort('-createdAt')
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const total = await Booking.countDocuments(filter);

    res.json({
      success: true,
      data: bookings.map(mapBookingToAdminResponse),
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        pages: Math.ceil(total / Number(limit))
      }
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getPendingReservations = async (req: Request, res: Response) => {
  try {
    const { page = 1, limit = 10 } = req.query;
    const skip = (Number(page) - 1) * Number(limit);

    const bookings = await Booking.find({ status: 'PENDING' })
      .populate('userId', 'firstName lastName email')
      .populate('listingId', 'title')
      .populate('experienceId', 'title')
      .populate('serviceId', 'title')
      .sort('-createdAt')
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const total = await Booking.countDocuments({ status: 'PENDING' });

    res.json({
      success: true,
      data: bookings.map(mapBookingToAdminResponse),
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        pages: Math.ceil(total / Number(limit))
      }
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateReservationStatus = async (req: Request, res: Response) => {
  try {
    const { status } = req.body;
    const normalizedStatus = String(status || '').toUpperCase();

    const allowed = ['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'REFUNDED'];
    if (!allowed.includes(normalizedStatus)) {
      return res.status(400).json({ success: false, message: 'Statut invalide' });
    }

    const booking = await Booking.findByIdAndUpdate(
      req.params.id,
      { status: normalizedStatus, updatedAt: new Date() },
      { new: true }
    )
      .populate('userId', 'firstName lastName email')
      .populate('listingId', 'title')
      .populate('experienceId', 'title')
      .populate('serviceId', 'title')
      .lean();

    if (!booking) return res.status(404).json({ success: false, message: 'Réservation introuvable' });

    res.json({ success: true, data: mapBookingToAdminResponse(booking), message: 'Statut de réservation mis à jour' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getBookingStats = async (req: Request, res: Response) => {
  try {
    const stats = await Booking.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getAdminDashboard = async (req: Request, res: Response) => {
  try {
    const [pendingListings, pendingServices, pendingExperiences, flaggedReviews, totalUsers, activeListings, totalBookings, platformRevenue, recentBookings] = await Promise.all([
      Listing.countDocuments({ status: 'DRAFT' }),
      Service.countDocuments({ status: 'DRAFT' }),
      Experience.countDocuments({ status: 'DRAFT' }),
      Review.countDocuments({ flagged: true }),
      User.countDocuments({ deletedAt: null }),
      Listing.countDocuments({ status: 'PUBLISHED' }),
      Booking.countDocuments(),
      sumRevenue(),
      Booking.find().sort('-createdAt').limit(5)
        .populate('userId', 'firstName lastName')
        .populate('listingId', 'title')
        .populate('experienceId', 'title')
        .populate('serviceId', 'title')
        .lean(),
    ]);

    res.json({
      success: true,
      data: {
        stats: { totalUsers, activeListings, totalBookings, platformRevenue },
        pending: {
          listings: pendingListings,
          services: pendingServices,
          experiences: pendingExperiences,
          reviews: flaggedReviews
        },
        recentActivity: recentBookings.map((b: any) => ({
          id: String(b._id),
          type: 'booking',
          title: (b.listingId || b.experienceId || b.serviceId)?.title || 'Booking',
          user: fullName(b.userId),
          status: b.status === 'PENDING' ? 'pending' : b.status === 'CANCELLED' ? 'warning' : 'success',
          createdAt: b.createdAt,
        }))
      }
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==================== PLATFORM SETTINGS ====================
const SETTINGS_FIELDS: Record<"general" | "security", Joi.SchemaMap> = {
  general: {
    siteName: Joi.string().trim().min(1).max(100),
    contactEmail: Joi.string().trim().email().max(200),
    supportPhone: Joi.string().trim().max(50).allow(''),
    whatsapp: Joi.string().trim().max(50).allow(''),
    workingHours: Joi.string().trim().max(100).allow(''),
    allowRegistrations: Joi.boolean(),
    maintenanceMode: Joi.boolean(),
    maintenanceMessage: Joi.string().trim().max(500).allow(''),
  },
  security: {
    passwordMinLength: Joi.number().integer().min(6).max(32),
  },
};

export const getSettings = async (_req: Request, res: Response) => {
  try {
    res.json({ success: true, data: { ...(await getPlatformSettings()), pushEnabled: pushEnabled() } });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateSettings = async (req: Request, res: Response) => {
  try {
    const category = req.params.category as keyof typeof SETTINGS_FIELDS;
    if (!Object.prototype.hasOwnProperty.call(SETTINGS_FIELDS, category)) {
      return res.status(404).json({ success: false, message: 'Unknown settings category' });
    }
    // Unknown fields (left over from older dashboards) are dropped, not refused.
    const { value, error } = Joi.object(SETTINGS_FIELDS[category])
      .options({ stripUnknown: true })
      .validate(req.body || {});
    if (error) return res.status(400).json({ success: false, message: error.details[0].message });
    const data = await updatePlatformSettings(category, value, (req as any).user?.id);
    res.json({ success: true, data, message: 'Settings saved' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};
