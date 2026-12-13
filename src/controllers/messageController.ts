import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Booking, Experience, Listing, Message, Service, User } from '../models';
import { ApiResponse } from '../types';
import { publicPresence } from '../utils/presence';
import { notifyUser } from '../services/notificationService';

const fullName = (user: any): string => {
  if (!user) return 'Utilisateur';
  return [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || 'Utilisateur';
};

export const getConversations = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String((req as any).user.id);

    const messages = await Message.find({
      $or: [{ senderId: userId }, { receiverId: userId }],
      deletedFor: { $ne: userId },
    })
      .sort({ createdAt: -1 })
      .populate('senderId', 'firstName lastName avatar role presence settings.showOnlineStatus')
      .populate('receiverId', 'firstName lastName avatar role presence settings.showOnlineStatus')
      .populate({
        path: 'bookingId',
        select: 'listingId experienceId serviceId',
        populate: [
          { path: 'listingId', select: 'title images' },
          { path: 'experienceId', select: 'title images' },
          { path: 'serviceId', select: 'title images' },
        ],
      })
      .limit(300)
      .exec();

    const byUser = new Map<string, any>();

    for (const msg of messages) {
      const sender = msg.senderId as any;
      const receiver = msg.receiverId as any;
      const other = String(sender?._id) === userId ? receiver : sender;
      const otherId = String(other?._id || '');
      if (!otherId) continue;

      if (!byUser.has(otherId)) {
        const booking: any = (msg as any).bookingId;
        const listingRef = booking?.listingId || booking?.experienceId || booking?.serviceId;
        byUser.set(otherId, {
          id: otherId,
          userId: otherId,
          userName: fullName(other),
          userAvatar: other?.avatar || null,
          lastMessage: msg.content,
          lastMessageTime: msg.createdAt,
          unreadCount: 0,
          ...publicPresence(other),
          listingTitle: listingRef?.title,
          listingImage: Array.isArray(listingRef?.images) ? listingRef.images[0] : undefined,
          isHost: ['HOST', 'PROVIDER'].includes(String(other?.role || '')),
        });
      }

      if (String(receiver?._id) === userId && !msg.isRead) {
        const current = byUser.get(otherId);
        current.unreadCount += 1;
      }
    }

    res.status(200).json({
      success: true,
      data: Array.from(byUser.values()),
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error fetching conversations',
    } as ApiResponse);
  }
};

export const getThread = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String((req as any).user.id);
    const { userId: otherUserId } = req.params;

    if (!mongoose.isValidObjectId(otherUserId)) {
      res.status(400).json({ success: false, error: 'Invalid user id' } as ApiResponse);
      return;
    }

    const [messages, other] = await Promise.all([
      Message.find({
        $or: [
          { senderId: userId, receiverId: otherUserId },
          { senderId: otherUserId, receiverId: userId },
        ],
        deletedFor: { $ne: userId },
      })
        .sort({ createdAt: 1 })
        .populate('senderId', '_id')
        .exec(),
      User.findById(otherUserId).select('firstName lastName avatar role presence settings.showOnlineStatus settings.allowDirectMessages').lean(),
    ]);

    const payload = messages.map((m) => {
      const sender = m.senderId as any;
      const senderIdStr = sender?._id ? String(sender._id) : String(m.senderId);
      return {
        id: String(m._id),
        content: m.content,
        type: m.type,
        createdAt: m.createdAt,
        isMine: senderIdStr === userId,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        messages: payload,
        participant: other
          ? {
              id: String((other as any)._id),
              name: fullName(other),
              avatar: (other as any).avatar || null,
              ...publicPresence(other),
            }
          : null,
      },
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error fetching thread',
    } as ApiResponse);
  }
};

/** True when the two users are linked by a booking (either side owns the offer). */
const shareABooking = async (a: string, b: string): Promise<boolean> => {
  const ownedBy = async (ownerId: string) => {
    const [listings, experiences, services] = await Promise.all([
      Listing.find({ hostId: ownerId }).select('_id').lean(),
      Experience.find({ providerId: ownerId }).select('_id').lean(),
      Service.find({ providerId: ownerId }).select('_id').lean(),
    ]);
    return {
      $or: [
        { listingId: { $in: listings.map((x) => x._id) } },
        { experienceId: { $in: experiences.map((x) => x._id) } },
        { serviceId: { $in: services.map((x) => x._id) } },
      ],
    };
  };
  const [ofB, ofA] = await Promise.all([ownedBy(b), ownedBy(a)]);
  return !!(await Booking.exists({ $or: [{ userId: a, ...ofB }, { userId: b, ...ofA }] }));
};

export const sendMessage = async (req: Request, res: Response): Promise<void> => {
  try {
    const sender = (req as any).user;
    const senderId = String(sender.id);
    const { receiverId, type = 'TEXT', bookingId } = req.body || {};
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';

    if (!content || !mongoose.isValidObjectId(receiverId) || String(receiverId) === senderId) {
      res.status(400).json({ success: false, error: 'A recipient and a message are required' } as ApiResponse);
      return;
    }
    const receiver: any = await User.findById(receiverId).select('isActive settings.allowDirectMessages').lean();
    if (!receiver || receiver.isActive === false) {
      res.status(404).json({ success: false, error: 'Recipient not found' } as ApiResponse);
      return;
    }

    // "Direct messages" off: only people already in a conversation or linked
    // by a booking can write. Admins (support) always can.
    if (receiver.settings?.allowDirectMessages === false && sender.role !== 'ADMIN') {
      const alreadyTalking = await Message.exists({ senderId: receiverId, receiverId: senderId });
      if (!alreadyTalking && !(await shareABooking(senderId, String(receiverId)))) {
        res.status(403).json({
          success: false,
          code: 'DIRECT_MESSAGES_DISABLED',
          error: 'This user does not accept direct messages',
        } as ApiResponse);
        return;
      }
    }

    const message = await Message.create({
      senderId,
      receiverId,
      content,
      type,
      bookingId: mongoose.isValidObjectId(bookingId) ? bookingId : undefined,
    });

    // The recipient sees the conversation again if they had deleted it.
    await Message.updateMany(
      { $or: [{ senderId, receiverId }, { senderId: receiverId, receiverId: senderId }], deletedFor: receiverId },
      { $pull: { deletedFor: receiverId } }
    );

    const name = [sender.firstName, sender.lastName].filter(Boolean).join(' ') || 'MoxBNB';
    notifyUser(String(receiverId), 'newMessage', { name, preview: content.length > 140 ? `${content.slice(0, 137)}…` : content }, {
      senderId,
      senderName: name,
      screen: 'Chat',
    });

    res.status(201).json({
      success: true,
      data: message,
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error sending message',
    } as ApiResponse);
  }
};

export const markConversationAsRead = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const { userId: otherUserId } = req.params;

    await Message.updateMany(
      { senderId: otherUserId, receiverId: userId, isRead: false },
      { $set: { isRead: true } }
    );

    res.status(200).json({
      success: true,
      message: 'Conversation marked as read',
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error marking conversation as read',
    } as ApiResponse);
  }
};

export const deleteConversation = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const { userId: otherUserId } = req.params;

    // Hidden for this user only: the other person keeps the history.
    await Message.updateMany(
      {
        $or: [
          { senderId: userId, receiverId: otherUserId },
          { senderId: otherUserId, receiverId: userId },
        ],
      },
      { $addToSet: { deletedFor: userId } }
    );

    res.status(200).json({
      success: true,
      message: 'Conversation deleted',
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error deleting conversation',
    } as ApiResponse);
  }
};

export const messageController = {
  getConversations,
  getThread,
  sendMessage,
  markConversationAsRead,
  deleteConversation,
};
