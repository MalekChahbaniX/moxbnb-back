import mongoose, { Document, Schema } from 'mongoose';

/**
 * Platform-wide settings edited from the admin dashboard.
 * A single document (key "platform") holds them all.
 */
export interface IPlatformSettings extends Document {
  key: string;
  general: {
    siteName: string;
    contactEmail: string;
    supportPhone: string;
    whatsapp: string;
    workingHours: string;
    allowRegistrations: boolean;
    maintenanceMode: boolean;
    maintenanceMessage: string;
  };
  security: {
    passwordMinLength: number;
  };
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const platformSettingsSchema = new Schema<IPlatformSettings>({
  key: { type: String, required: true, unique: true, default: 'platform' },
  general: {
    siteName: { type: String, trim: true, maxlength: 100, default: 'MoxBNB' },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 200, default: 'support@moxbnb.com' },
    supportPhone: { type: String, trim: true, maxlength: 50, default: '+216 28 653 396' },
    whatsapp: { type: String, trim: true, maxlength: 50, default: '+216 28 653 396' },
    workingHours: { type: String, trim: true, maxlength: 100, default: '24/7' },
    allowRegistrations: { type: Boolean, default: true },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: { type: String, trim: true, maxlength: 500, default: '' },
  },
  security: {
    passwordMinLength: { type: Number, min: 6, max: 32, default: 6 },
  },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

export const PlatformSettings = mongoose.model<IPlatformSettings>('PlatformSettings', platformSettingsSchema);
