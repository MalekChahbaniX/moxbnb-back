import { User } from '../models';

/** A user counts as online if the app said so and was active in the last 3 minutes. */
export const ONLINE_WINDOW_MS = 3 * 60 * 1000;
const WRITE_EVERY_MS = 60 * 1000;
const lastWrite = new Map<string, number>();

/** Called on every authenticated request: at most one database write per minute and user. */
export const touchLastSeen = (userId: string): void => {
  const now = Date.now();
  if (now - (lastWrite.get(userId) || 0) < WRITE_EVERY_MS) return;
  lastWrite.set(userId, now);
  User.updateOne({ _id: userId }, { $set: { 'presence.lastSeenAt': new Date(now) } }).catch(() => undefined);
};

export const setPresence = async (userId: string, online: boolean): Promise<void> => {
  lastWrite.set(userId, Date.now());
  await User.updateOne({ _id: userId }, { $set: { 'presence.online': online, 'presence.lastSeenAt': new Date() } });
};

export const isOnlineNow = (user: any): boolean => {
  const seen = user?.presence?.lastSeenAt ? new Date(user.presence.lastSeenAt).getTime() : 0;
  return !!user?.presence?.online && Date.now() - seen < ONLINE_WINDOW_MS;
};

/**
 * What others may see of a user's presence. A user who turned off
 * "show online status" appears with no status at all.
 */
export const publicPresence = (user: any): { isOnline: boolean; lastSeenAt: Date | null } | { isOnline: false; lastSeenAt: null; hidden: true } => {
  if (user?.settings?.showOnlineStatus === false) return { isOnline: false, lastSeenAt: null, hidden: true };
  return { isOnline: isOnlineNow(user), lastSeenAt: user?.presence?.lastSeenAt || null };
};
