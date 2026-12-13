import { PlatformSettings } from '../models';

export interface PlatformSettingsData {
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
  security: { passwordMinLength: number };
  updatedAt?: Date;
}

// Read on most requests (maintenance check), so keep a short in-memory copy.
const CACHE_MS = 15_000;
let cached: { value: PlatformSettingsData; at: number } | null = null;

const toData = (doc: any): PlatformSettingsData => ({
  general: { ...doc.general },
  security: { ...doc.security },
  updatedAt: doc.updatedAt,
});

export const getPlatformSettings = async (): Promise<PlatformSettingsData> => {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const doc = await PlatformSettings.findOneAndUpdate(
    { key: 'platform' },
    { $setOnInsert: { key: 'platform' } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean();
  const value = toData(doc);
  cached = { value, at: Date.now() };
  return value;
};

export const updatePlatformSettings = async (
  category: 'general' | 'security',
  values: Record<string, unknown>,
  userId?: string
): Promise<PlatformSettingsData> => {
  const $set: Record<string, unknown> = { updatedBy: userId };
  for (const [field, value] of Object.entries(values)) $set[`${category}.${field}`] = value;
  const doc = await PlatformSettings.findOneAndUpdate(
    { key: 'platform' },
    { $set },
    { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
  ).lean();
  const value = toData(doc);
  cached = { value, at: Date.now() };
  return value;
};

/** Settings anyone may read (apps show them before login). */
export const publicPlatformSettings = (s: PlatformSettingsData) => ({
  siteName: s.general.siteName,
  contactEmail: s.general.contactEmail,
  supportPhone: s.general.supportPhone,
  whatsapp: s.general.whatsapp,
  workingHours: s.general.workingHours,
  allowRegistrations: s.general.allowRegistrations,
  maintenanceMode: s.general.maintenanceMode,
  maintenanceMessage: s.general.maintenanceMessage,
  passwordMinLength: s.security.passwordMinLength,
  onlinePaymentEnabled: onlinePaymentEnabled(),
});

/**
 * Online payment is switched on from the server .env (ONLINE_PAYMENT_ENABLED=true)
 * once a real payment provider account is configured. Off by default.
 */
export const onlinePaymentEnabled = (): boolean =>
  String(process.env.ONLINE_PAYMENT_ENABLED || '').toLowerCase() === 'true';
