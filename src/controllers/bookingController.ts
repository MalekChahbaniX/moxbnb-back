import { Request, Response } from 'express';
import { notifyUser, bookingParams, bookingOwnerId } from '../services/notificationService';
import { Booking, Review } from '../models';
import { ApiResponse } from '../types';
import { calculatePromotionQuote, findRedeemablePromoCode, redeemPromoCode, releasePromoCodeForBooking, undoPromoCodeRedemption } from '../utils/promotionPricing';

export const getBookings = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const { status } = req.query;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));

    const query: any = { userId };
    if (status) {
      query.status = String(status).toUpperCase();
    }

    const skip = (page - 1) * limit;
    const owner = { select: 'firstName lastName avatar' };

    const bookings = await Booking.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate({ path: 'listingId', select: 'title images price currency city country address hostId', populate: { path: 'hostId', ...owner } })
      .populate({ path: 'experienceId', select: 'title images price currency duration city location providerId', populate: { path: 'providerId', ...owner } })
      .populate({ path: 'serviceId', select: 'title images price currency duration city location providerId', populate: { path: 'providerId', ...owner } })
      .exec();

    const total = await Booking.countDocuments(query);

    // Tell the app which bookings already have the client's review.
    const reviewed = new Set(
      (await Review.find({ userId, bookingId: { $in: bookings.map((b) => b._id) } }).select('bookingId').lean())
        .map((r: any) => String(r.bookingId))
    );
    // Seeded bookings carry an internal marker in specialRequests: never show it to guests.
    const data = bookings.map((b) => {
      const o: any = b.toObject();
      if (typeof o.specialRequests === 'string' && o.specialRequests.startsWith('Moxbnb review seed')) o.specialRequests = undefined;
      return { ...o, reviewed: reviewed.has(String(b._id)) };
    });

    res.status(200).json({
      success: true,
      data,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error fetching bookings'
    } as ApiResponse);
  }
};

export const createBooking = async (req: Request, res: Response): Promise<void> => {
  let claimedPromoCodeId: any;
  let claimedUserId: string | undefined;
  try {
    const userId = (req as any).user.id;
    const type = req.body.type;
    const itemKey = type === 'PROPERTY' ? 'listingId' : type === 'EXPERIENCE' ? 'experienceId' : type === 'SERVICE' ? 'serviceId' : null;
    const suppliedItems = ['listingId', 'experienceId', 'serviceId'].filter((key) => req.body[key]);
    if (!itemKey || suppliedItems.length !== 1 || suppliedItems[0] !== itemKey) {
      res.status(400).json({ success: false, error: 'Provide exactly one offer ID matching the booking type' } as ApiResponse);
      return;
    }

    const quote = await calculatePromotionQuote({
      type,
      itemId: req.body[itemKey],
      checkIn: req.body.checkIn,
      checkOut: req.body.checkOut,
      guests: req.body.guests,
    });

    let discountAmount = quote.offerDiscount;
    let totalPrice = quote.offerPrice;
    let promotionSource: 'NONE' | 'OFFER' | 'COUPON' = quote.offerActive ? 'OFFER' : 'NONE';
    let normalizedPromoCode: string | undefined;
    let promoCodeId: any;

    if (req.body.promoCode) {
      const promoCode = await findRedeemablePromoCode(String(req.body.promoCode), userId);
      const couponDiscount = Math.round(quote.originalPrice * (promoCode.percent / 100) * 100) / 100;
      // Coupon and offer promotion are not cumulative: the client always gets
      // the best of the two, and the coupon is only consumed when it is used.
      if (couponDiscount > quote.offerDiscount) {
        normalizedPromoCode = promoCode.code;
        promoCodeId = promoCode._id;
        discountAmount = couponDiscount;
        totalPrice = Math.max(0, quote.originalPrice - discountAmount);
        promotionSource = 'COUPON';
      }
    }

    if (normalizedPromoCode) {
      const claimedCode = await redeemPromoCode(promoCodeId, userId);
      if (!claimedCode) {
        res.status(409).json({ success: false, error: 'This promo code has just reached its usage limit or was already used' } as ApiResponse);
        return;
      }
      claimedPromoCodeId = promoCodeId;
      claimedUserId = userId;
    }

    // Only take booking details from the client: prices, discounts and
    // payment/booking statuses are always computed by the server.
    const bookingData = {
      type,
      [itemKey]: req.body[itemKey],
      checkIn: req.body.checkIn,
      // Only stays have a check-out date; experiences and services happen on one day.
      checkOut: type === 'PROPERTY' ? req.body.checkOut : undefined,
      guests: req.body.guests,
      specialRequests: req.body.specialRequests,
      paymentProvider: req.body.paymentProvider,
      totalPrice,
      basePrice: quote.originalPrice,
      discountAmount,
      promotionSource,
      promoCode: normalizedPromoCode,
      currency: quote.currency,
      userId,
    };

    const booking = new Booking(bookingData);
    await booking.save();

    // Populate related data
    await booking.populate('listingId');
    await booking.populate('experienceId');
    await booking.populate('serviceId');

    const owner = bookingOwnerId(booking);
    if (owner) {
      const client = (req as any).user;
      notifyUser(owner, 'bookingRequest', bookingParams(booking, [client?.firstName, client?.lastName].filter(Boolean).join(' ')), {
        bookingId: String(booking._id),
        screen: 'ProBookings',
      });
    }

    res.status(201).json({
      success: true,
      data: booking
    } as ApiResponse);
  } catch (error: any) {
    if (claimedPromoCodeId && claimedUserId) {
      await undoPromoCodeRedemption(claimedPromoCodeId, claimedUserId);
    }
    if (typeof error?.message === 'string' && (error.message === 'Invalid offer ID' || error.message === 'This offer is unavailable for booking' ||
      error?.message === 'Check-out date must be after check-in date' ||
      error.message.startsWith('This experience accepts at most') ||
      error.message.toLowerCase().includes('promo code'))) {
      res.status(400).json({ success: false, error: error.message } as ApiResponse);
      return;
    }
    res.status(500).json({
      success: false,
      error: error.message || 'Server error creating booking'
    } as ApiResponse);
  }
};

export const getBookingById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = (req as any).user.id;

    const booking = await Booking.findOne({ _id: id, userId })
      .populate('listingId')
      .populate('experienceId')
      .populate('serviceId')
      .populate('userId', 'firstName lastName email phone')
      .exec();

    if (!booking) {
      res.status(404).json({
        success: false,
        error: 'Booking not found'
      } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      data: booking
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error fetching booking'
    } as ApiResponse);
  }
};

export const updateBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = (req as any).user.id;

    // Clients may only edit their special requests. Dates, prices, promo
    // codes and statuses go through dedicated flows (cancel, payment...).
    const update: Record<string, unknown> = {};
    if (typeof req.body?.specialRequests === 'string') {
      update.specialRequests = req.body.specialRequests.slice(0, 1000);
    }

    const booking = await Booking.findOneAndUpdate(
      { _id: id, userId },
      { $set: update },
      { new: true, runValidators: true }
    )
      .populate('listingId')
      .populate('experienceId')
      .populate('serviceId')
      .exec();

    if (!booking) {
      res.status(404).json({
        success: false,
        error: 'Booking not found or access denied'
      } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      data: booking
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error updating booking'
    } as ApiResponse);
  }
};

export const cancelBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = (req as any).user.id;

    const booking = await Booking.findOneAndUpdate(
      { _id: id, userId, status: { $nin: ['CANCELLED', 'COMPLETED', 'REFUNDED'] } },
      { status: 'CANCELLED' },
      { new: true }
    );

    if (!booking) {
      res.status(404).json({
        success: false,
        error: 'Booking not found, already closed or access denied'
      } as ApiResponse);
      return;
    }

    // An unpaid booking that is cancelled gives its promo code back to the client.
    if (booking.promoCode && booking.paymentStatus !== 'COMPLETED') {
      await releasePromoCodeForBooking(booking.promoCode, userId);
    }

    await booking.populate([
      { path: 'listingId', select: 'title hostId' },
      { path: 'experienceId', select: 'title providerId' },
      { path: 'serviceId', select: 'title providerId' },
    ]);
    const owner = bookingOwnerId(booking);
    if (owner) {
      const client = (req as any).user;
      notifyUser(owner, 'bookingCancelledByClient', bookingParams(booking, [client?.firstName, client?.lastName].filter(Boolean).join(' ')), {
        bookingId: String(booking._id),
        screen: 'ProBookings',
      });
    }

    res.status(200).json({
      success: true,
      data: booking,
      message: 'Booking cancelled successfully'
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error cancelling booking'
    } as ApiResponse);
  }
};

export const confirmBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    // Admin only (see routes): confirms a booking that is still pending.
    const booking = await Booking.findOneAndUpdate(
      { _id: id, status: 'PENDING' },
      { status: 'CONFIRMED' },
      { new: true }
    );

    if (!booking) {
      res.status(404).json({
        success: false,
        error: 'Booking not found or not pending'
      } as ApiResponse);
      return;
    }

    await booking.populate([{ path: 'listingId', select: 'title' }, { path: 'experienceId', select: 'title' }, { path: 'serviceId', select: 'title' }]);
    notifyUser(String(booking.userId), 'bookingConfirmed', bookingParams(booking), { bookingId: String(booking._id), screen: 'MyBookings' });

    res.status(200).json({
      success: true,
      data: booking,
      message: 'Booking confirmed successfully'
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error confirming booking'
    } as ApiResponse);
  }
};

export const bookingController = {
  getBookings,
  createBooking,
  getBookingById,
  updateBooking,
  cancelBooking,
  confirmBooking
};
