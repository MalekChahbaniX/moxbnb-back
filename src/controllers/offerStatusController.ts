import { Response } from 'express';
import { Experience, Service } from '../models';

/**
 * PATCH /api/experiences/:id and PATCH /api/services/:id with { status }.
 * Lets a provider publish or pause one of their own offers without sending the
 * whole offer again (the PUT routes validate a full payload).
 */
const ALLOWED = {
  experience: ['DRAFT', 'PUBLISHED', 'CANCELLED', 'ARCHIVED'],
  service: ['DRAFT', 'PUBLISHED', 'UNAVAILABLE', 'ARCHIVED'],
} as const;

export const setOfferStatus = (kind: 'experience' | 'service') => async (req: any, res: Response): Promise<void> => {
  try {
    const status = String(req.body?.status || '').toUpperCase();
    const allowed: readonly string[] = ALLOWED[kind];
    if (!allowed.includes(status)) {
      res.status(400).json({ success: false, error: `Status must be one of ${allowed.join(', ')}` });
      return;
    }
    const model: any = kind === 'experience' ? Experience : Service;
    const filter: any = { _id: req.params.id };
    if (req.user?.role !== 'ADMIN') filter.providerId = req.user?.id;
    const offer = await model.findOneAndUpdate(filter, { $set: { status } }, { new: true, runValidators: true });
    if (!offer) {
      res.status(404).json({ success: false, error: `${kind === 'experience' ? 'Experience' : 'Service'} not found or access denied` });
      return;
    }
    res.status(200).json({ success: true, data: offer });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message || 'Server error updating status' });
  }
};
