import { User } from '../models';
import { logger } from '../utils/logger';

/**
 * Push notifications through Firebase Cloud Messaging.
 *
 * Off until the server .env has FIREBASE_SERVICE_ACCOUNT_BASE64: the Firebase
 * service-account JSON file, base64-encoded on one line
 * (base64 -w0 service-account.json). Without it, sending is a no-op.
 */
let messagingInstance: any = null;
let initialised = false;

const messaging = (): any => {
  if (initialised) return messagingInstance;
  initialised = true;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (!raw) {
    logger.info('Push notifications disabled: FIREBASE_SERVICE_ACCOUNT_BASE64 is not set');
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const admin = require('firebase-admin');
    const credentials = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    const app = admin.apps.length ? admin.app() : admin.initializeApp({ credential: admin.credential.cert(credentials) });
    messagingInstance = app.messaging();
    logger.info(`Push notifications enabled (Firebase project ${credentials.project_id})`);
  } catch (error: any) {
    logger.error(`Push notifications disabled: invalid Firebase credentials (${error?.message})`);
    messagingInstance = null;
  }
  return messagingInstance;
};

export const pushEnabled = (): boolean => messaging() !== null;

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

export const sendPush = async (
  userId: string,
  payload: { title: string; body: string; data?: Record<string, string> }
): Promise<void> => {
  const fcm = messaging();
  if (!fcm) return;
  const user = await User.findById(userId).select('+pushTokens').lean();
  const tokens = ((user as any)?.pushTokens || []).map((t: any) => t.token).filter(Boolean);
  if (!tokens.length) return;

  const response = await fcm.sendEachForMulticast({
    tokens,
    notification: { title: payload.title, body: payload.body },
    data: payload.data || {},
    android: { priority: 'high', notification: { channelId: 'moxbnb-default', sound: 'default' } },
    apns: { payload: { aps: { sound: 'default' } } },
  });

  // Forget tokens of uninstalled apps / logged-out devices.
  const dead: string[] = [];
  response.responses.forEach((r: any, i: number) => {
    if (!r.success && INVALID_TOKEN_CODES.has(r.error?.code)) dead.push(tokens[i]);
  });
  if (dead.length) {
    await User.updateOne({ _id: userId }, { $pull: { pushTokens: { token: { $in: dead } } } });
  }
};
