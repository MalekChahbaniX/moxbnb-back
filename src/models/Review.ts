import mongoose, { Schema, Document } from 'mongoose';

export interface IReview extends Document {
  rating: number;
  comment?: string;
  images: string[];
  userId: mongoose.Types.ObjectId;
  listingId?: mongoose.Types.ObjectId;
  experienceId?: mongoose.Types.ObjectId;
  serviceId?: mongoose.Types.ObjectId;
  bookingId: mongoose.Types.ObjectId;
  // Moderation: reviews reported by users wait for an admin decision.
  flagged: boolean;
  reports: Array<{ userId: mongoose.Types.ObjectId; reason: string; createdAt: Date }>;
  hidden: boolean;
  moderationStatus?: 'APPROVED' | 'REJECTED';
  moderationReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const reviewSchema = new Schema<IReview>({
  rating: {
    type: Number,
    required: true,
    min: 1,
    max: 5
  },
  comment: {
    type: String,
    trim: true,
    maxlength: 1000
  },
  images: [{
    type: String
  }],
  userId: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  listingId: {
    type: Schema.Types.ObjectId,
    ref: 'Listing'
  },
  experienceId: {
    type: Schema.Types.ObjectId,
    ref: 'Experience'
  },
  serviceId: {
    type: Schema.Types.ObjectId,
    ref: 'Service'
  },
  bookingId: {
    type: Schema.Types.ObjectId,
    ref: 'Booking',
    required: true
  },
  flagged: { type: Boolean, default: false },
  reports: [{
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    createdAt: { type: Date, default: Date.now }
  }],
  // A rejected review is hidden from every public page and from ratings.
  hidden: { type: Boolean, default: false },
  moderationStatus: { type: String, enum: ['APPROVED', 'REJECTED'] },
  moderationReason: { type: String, maxlength: 500 }
}, {
  timestamps: true
});

// Indexes
reviewSchema.index({ userId: 1 });
reviewSchema.index({ listingId: 1 });
reviewSchema.index({ experienceId: 1 });
reviewSchema.index({ serviceId: 1 });
reviewSchema.index({ bookingId: 1 });
reviewSchema.index({ rating: 1 });
reviewSchema.index({ flagged: 1 });
reviewSchema.index({ createdAt: -1 });

// Unique index to prevent duplicate reviews
reviewSchema.index({ userId: 1, bookingId: 1 }, { unique: true });

export const Review = mongoose.model<IReview>('Review', reviewSchema);
