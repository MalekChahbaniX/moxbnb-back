import { Notification, User } from '../models';
import { emailService } from './emailService';
import { sendPush } from './pushService';
import { isOnlineNow } from '../utils/presence';
import { logger } from '../utils/logger';

/**
 * One entry point for every user notification. Each event:
 *  - is always saved in the in-app list (Notifications screen);
 *  - is pushed to the phone if "push notifications" is on;
 *  - is emailed if "email notifications" is on;
 * and the topic switches ("booking updates", "new messages", "promotions")
 * turn push and email off for that topic.
 */

type Lang = 'fr' | 'en' | 'ar';
type Topic = 'booking' | 'message' | 'promotion';

type EventKey =
  | 'bookingRequest'
  | 'bookingConfirmed'
  | 'bookingCancelledByHost'
  | 'bookingCancelledByClient'
  | 'bookingCompleted'
  | 'newMessage';

const EVENTS: Record<EventKey, { topic: Topic; type: string }> = {
  bookingRequest: { topic: 'booking', type: 'BOOKING_REQUEST' },
  bookingConfirmed: { topic: 'booking', type: 'BOOKING_CONFIRMED' },
  bookingCancelledByHost: { topic: 'booking', type: 'BOOKING_CANCELLED' },
  bookingCancelledByClient: { topic: 'booking', type: 'BOOKING_CANCELLED' },
  bookingCompleted: { topic: 'booking', type: 'BOOKING_COMPLETED' },
  newMessage: { topic: 'message', type: 'NEW_MESSAGE' },
};

type Params = { offer?: string; name?: string; dates?: string; preview?: string };

const TEXTS: Record<Lang, Record<EventKey, (p: Params) => { title: string; body: string }>> = {
  fr: {
    bookingRequest: (p) => ({ title: 'Nouvelle demande de réservation', body: `${p.name} souhaite réserver « ${p.offer} »${p.dates ? ` (${p.dates})` : ''}. Confirmez ou refusez la demande.` }),
    bookingConfirmed: (p) => ({ title: 'Réservation confirmée', body: `Votre réservation « ${p.offer} »${p.dates ? ` (${p.dates})` : ''} est confirmée.` }),
    bookingCancelledByHost: (p) => ({ title: 'Réservation annulée', body: `Votre réservation « ${p.offer} » a été annulée par l'hôte.` }),
    bookingCancelledByClient: (p) => ({ title: 'Réservation annulée par le client', body: `${p.name} a annulé sa réservation « ${p.offer} »${p.dates ? ` (${p.dates})` : ''}.` }),
    bookingCompleted: (p) => ({ title: 'Séjour terminé', body: `Votre réservation « ${p.offer} » est terminée. Pensez à laisser un avis !` }),
    newMessage: (p) => ({ title: `Nouveau message de ${p.name}`, body: p.preview || '' }),
  },
  en: {
    bookingRequest: (p) => ({ title: 'New booking request', body: `${p.name} wants to book "${p.offer}"${p.dates ? ` (${p.dates})` : ''}. Accept or decline the request.` }),
    bookingConfirmed: (p) => ({ title: 'Booking confirmed', body: `Your booking "${p.offer}"${p.dates ? ` (${p.dates})` : ''} is confirmed.` }),
    bookingCancelledByHost: (p) => ({ title: 'Booking cancelled', body: `Your booking "${p.offer}" was cancelled by the host.` }),
    bookingCancelledByClient: (p) => ({ title: 'Booking cancelled by the guest', body: `${p.name} cancelled the booking "${p.offer}"${p.dates ? ` (${p.dates})` : ''}.` }),
    bookingCompleted: (p) => ({ title: 'Stay completed', body: `Your booking "${p.offer}" is completed. Feel free to leave a review!` }),
    newMessage: (p) => ({ title: `New message from ${p.name}`, body: p.preview || '' }),
  },
  ar: {
    bookingRequest: (p) => ({ title: 'طلب حجز جديد', body: `يرغب ${p.name} في حجز «${p.offer}»${p.dates ? ` (${p.dates})` : ''}. يرجى قبول الطلب أو رفضه.` }),
    bookingConfirmed: (p) => ({ title: 'تم تأكيد الحجز', body: `تم تأكيد حجزك «${p.offer}»${p.dates ? ` (${p.dates})` : ''}.` }),
    bookingCancelledByHost: (p) => ({ title: 'تم إلغاء الحجز', body: `ألغى المضيف حجزك «${p.offer}».` }),
    bookingCancelledByClient: (p) => ({ title: 'ألغى العميل الحجز', body: `ألغى ${p.name} حجز «${p.offer}»${p.dates ? ` (${p.dates})` : ''}.` }),
    bookingCompleted: (p) => ({ title: 'انتهت الإقامة', body: `انتهى حجزك «${p.offer}». لا تنس ترك تقييم!` }),
    newMessage: (p) => ({ title: `رسالة جديدة من ${p.name}`, body: p.preview || '' }),
  },
};

const EMAIL_FOOTER: Record<Lang, string> = {
  fr: 'Vous recevez cet email car les notifications par email sont activées dans vos paramètres MoxBNB.',
  en: 'You receive this email because email notifications are on in your MoxBNB settings.',
  ar: 'تتلقى هذا البريد لأن إشعارات البريد الإلكتروني مفعلة في إعدادات MoxBNB.',
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

// New-message emails: at most one per conversation every 30 minutes.
const MESSAGE_EMAIL_GAP_MS = 30 * 60 * 1000;
const lastMessageEmail = new Map<string, number>();

const topicEnabled = (settings: any, topic: Topic): boolean => {
  if (topic === 'booking') return settings?.bookingUpdates !== false;
  if (topic === 'message') return settings?.newMessages !== false;
  return settings?.promotions === true;
};

export const notifyUser = async (
  userId: string,
  event: EventKey,
  params: Params,
  data: Record<string, string> = {}
): Promise<void> => {
  try {
    const user: any = await User.findById(userId).select('email firstName isActive settings presence').lean();
    if (!user || user.isActive === false) return;

    const lang: Lang = ['fr', 'en', 'ar'].includes(user.settings?.language) ? user.settings.language : 'fr';
    const { title, body } = TEXTS[lang][event](params);
    const { topic, type } = EVENTS[event];
    const payloadData = { ...data, type, event };

    await Notification.create({ userId, title, message: body, type, data: payloadData });

    if (!topicEnabled(user.settings, topic)) return;

    if (user.settings?.pushNotifications !== false) {
      sendPush(String(userId), { title, body, data: payloadData }).catch((e) =>
        logger.error(`Push failed for ${userId}: ${e?.message}`)
      );
    }

    if (user.settings?.emailNotifications !== false && user.email) {
      if (event === 'newMessage') {
        // No email when the person is in the app, and not one per message.
        if (isOnlineNow(user)) return;
        const key = `${userId}:${data.senderId || ''}`;
        if (Date.now() - (lastMessageEmail.get(key) || 0) < MESSAGE_EMAIL_GAP_MS) return;
        lastMessageEmail.set(key, Date.now());
      }
      const dir = lang === 'ar' ? 'rtl' : 'ltr';
      emailService
        .sendEmail({
          to: user.email,
          subject: `${title} - MoxBNB`,
          text: `${title}\n\n${body}\n\n${EMAIL_FOOTER[lang]}`,
          html: `<div dir="${dir}" style="font-family:Arial,sans-serif;max-width:560px">
            <h2 style="color:#e8472e">${escapeHtml(title)}</h2>
            <p style="font-size:15px;line-height:1.5;color:#1a1614">${escapeHtml(body)}</p>
            <p style="font-size:12px;color:#9e9188;margin-top:32px">${escapeHtml(EMAIL_FOOTER[lang])}</p>
          </div>`,
        })
        .catch((e) => logger.error(`Notification email failed for ${userId}: ${e?.message}`));
    }
  } catch (error: any) {
    // A notification problem must never break the action that triggered it.
    logger.error(`notifyUser(${event}) failed: ${error?.message}`);
  }
};

const fmt = (d?: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/** Builds the params shared by booking notifications from a populated booking. */
export const bookingParams = (booking: any, clientName?: string): Params => {
  const offer = booking?.listingId?.title || booking?.experienceId?.title || booking?.serviceId?.title || 'MoxBNB';
  const start = fmt(booking?.checkIn);
  const end = fmt(booking?.checkOut);
  return { offer, name: clientName, dates: start && end && start !== end ? `${start} → ${end}` : start };
};

/** Owner (host or provider) of the offer a booking is for. */
export const bookingOwnerId = (booking: any): string | null => {
  const owner = booking?.listingId?.hostId || booking?.experienceId?.providerId || booking?.serviceId?.providerId;
  return owner ? String(owner._id || owner) : null;
};
