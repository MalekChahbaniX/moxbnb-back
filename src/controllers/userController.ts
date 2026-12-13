import { Request, Response } from 'express';
import Joi from 'joi';
import { publicPresence, setPresence } from '../utils/presence';
import { pushEnabled } from '../services/pushService';
import { getPlatformSettings } from '../utils/platformSettings';
import { Booking, Review, User } from '../models';
import { ApiResponse } from '../types';
import { AuthenticatedRequest } from '../middleware/auth';

export const getUsers = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { page = 1, limit = 20, role, search } = req.query as Record<string, string>;
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const query: any = { isActive: true };
    if (role) query.role = role;
    if (search) {
      query.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }

    const users = await User.find(query)
      .select('-password')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .exec();

    const total = await User.countDocuments(query);

    res.status(200).json({
      success: true,
      data: users,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
        hasNext: skip + limitNum < total,
        hasPrev: pageNum > 1
      }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error fetching users'
    } as ApiResponse);
  }
};

export const getUserById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    if (!/^[0-9a-fA-F]{24}$/.test(id)) {
      res.status(400).json({
        success: false,
        error: 'Invalid user ID'
      } as ApiResponse);
      return;
    }

    // Public profile only: this route is reachable without authentication, so
    // contact details and personal data (email, phone, birth date, settings,
    // favorites...) must never be returned here.
    const user = await User.findById(id)
      .select('firstName lastName avatar role isVerified isActive bio companyName specialization experience serviceTypes city description createdAt presence settings.profileVisibility settings.showOnlineStatus')
      .lean()
      .exec();

    if (!user || !user.isActive) {
      res.status(404).json({
        success: false,
        error: 'User not found'
      } as ApiResponse);
      return;
    }

    const { presence, settings, isActive, ...profile } = user as any;
    const presenceInfo = publicPresence(user);
    // "Private" profile: only the first name, the initial of the last name and the photo.
    const data = settings?.profileVisibility === 'private'
      ? {
          _id: profile._id,
          firstName: profile.firstName,
          lastName: profile.lastName ? `${String(profile.lastName).charAt(0)}.` : '',
          avatar: profile.avatar,
          role: profile.role,
          isVerified: profile.isVerified,
          isPrivate: true,
          ...presenceInfo,
        }
      : { ...profile, isPrivate: false, ...presenceInfo };

    res.status(200).json({
      success: true,
      data: { user: data }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error fetching user'
    } as ApiResponse);
  }
};

// Update user profile
export const updateProfile = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user?.id;
    const { firstName, lastName, phone, avatar, dateOfBirth, nationality, bio, emergencyContact } = req.body;

    const user = await User.findById(userId);
    if (!user) {
      res.status(404).json({
        success: false,
        error: 'User not found'
      } as ApiResponse);
      return;
    }

    // Update allowed fields
    if (firstName) user.firstName = firstName;
    if (lastName) user.lastName = lastName;
    if (phone) user.phone = phone;
    if (avatar) user.avatar = avatar;
    if (dateOfBirth) user.dateOfBirth = dateOfBirth;
    if (nationality) user.nationality = nationality;
    if (bio) user.bio = bio;
    if (emergencyContact) user.emergencyContact = emergencyContact;

    await user.save();

    res.status(200).json({
      success: true,
      data: { user }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error updating profile'
    } as ApiResponse);
  }
};

// Change password
export const changePassword = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user?.id;
    const { currentPassword, newPassword } = req.body;

    // password is `select: false` in the model: load it explicitly to compare it.
    const user = await User.findById(userId).select('+password');
    if (!user) {
      res.status(404).json({
        success: false,
        error: 'User not found'
      } as ApiResponse);
      return;
    }

    // Verify current password
    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      res.status(400).json({
        success: false,
        error: 'Current password is incorrect'
      } as ApiResponse);
      return;
    }

    const { passwordMinLength } = (await getPlatformSettings()).security;
    if (typeof newPassword !== 'string' || newPassword.length < passwordMinLength) {
      res.status(400).json({
        success: false,
        code: 'PASSWORD_TOO_SHORT',
        minLength: passwordMinLength,
        error: `Password must be at least ${passwordMinLength} characters long`
      } as ApiResponse);
      return;
    }

    // Update password
    user.password = newPassword;
    await user.save();

    res.status(200).json({
      success: true,
      data: { message: 'Password changed successfully' }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error changing password'
    } as ApiResponse);
  }
};

// Get user settings
export const getSettings = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user?.id;
    const user = await User.findById(userId).select('settings').exec();

    if (!user) {
      res.status(404).json({
        success: false,
        error: 'User not found'
      } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      data: user.settings || {}
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error fetching settings'
    } as ApiResponse);
  }
};

// Update user settings
const SETTINGS_SCHEMA = Joi.object({
  language: Joi.string().valid('fr', 'en', 'ar'),
  profileVisibility: Joi.string().valid('public', 'private'),
  showOnlineStatus: Joi.boolean(),
  allowDirectMessages: Joi.boolean(),
  pushNotifications: Joi.boolean(),
  emailNotifications: Joi.boolean(),
  bookingUpdates: Joi.boolean(),
  newMessages: Joi.boolean(),
  promotions: Joi.boolean(),
}).options({ stripUnknown: true });

export const updateSettings = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user?.id;
    // Only known settings, with the right type, are saved.
    const { value, error } = SETTINGS_SCHEMA.validate(req.body || {});
    if (error) {
      res.status(400).json({ success: false, error: error.details[0].message } as ApiResponse);
      return;
    }

    const $set: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) $set[`settings.${key}`] = val;
    const user = await User.findByIdAndUpdate(userId, { $set }, { new: true }).select('settings').lean();
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found' } as ApiResponse);
      return;
    }
    // Hiding the online status takes effect at once.
    if (value.showOnlineStatus === false) await setPresence(String(userId), false);

    res.status(200).json({
      success: true,
      data: (user as any).settings
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error updating settings'
    } as ApiResponse);
  }
};

// The app reports when it comes to the foreground (online) or leaves it (offline).
export const updatePresence = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const online = req.body?.online === true;
    const showOnline = req.user?.settings?.showOnlineStatus !== false;
    await setPresence(String(req.user?.id), online && showOnline);
    res.status(200).json({ success: true, data: { online: online && showOnline } } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message || 'Server error updating presence' } as ApiResponse);
  }
};

// Push notifications: the app registers the device's Firebase token after login.
export const registerPushToken = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const platform = req.body?.platform === 'ios' ? 'ios' : 'android';
    if (!token || token.length > 4096) {
      res.status(400).json({ success: false, error: 'Push token is required' } as ApiResponse);
      return;
    }
    // A device belongs to one account at a time (shared phone, account switch).
    await User.updateMany({ 'pushTokens.token': token }, { $pull: { pushTokens: { token } } });
    await User.updateOne(
      { _id: req.user?.id },
      { $push: { pushTokens: { $each: [{ token, platform, updatedAt: new Date() }], $slice: -10 } } }
    );
    res.status(200).json({ success: true, data: { pushEnabled: pushEnabled() } } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message || 'Server error saving push token' } as ApiResponse);
  }
};

// Logout: this device must stop receiving the user's notifications.
export const removePushToken = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (token) await User.updateOne({ _id: req.user?.id }, { $pull: { pushTokens: { token } } });
    res.status(200).json({ success: true } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message || 'Server error removing push token' } as ApiResponse);
  }
};

// Delete user account
export const deleteAccount = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user?.id;
    const { password } = req.body;

    // password is `select: false` in the model: load it explicitly to compare it.
    const user = await User.findById(userId).select('+password');
    if (!user) {
      res.status(404).json({
        success: false,
        error: 'User not found'
      } as ApiResponse);
      return;
    }

    // Verify password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      res.status(400).json({
        success: false,
        error: 'Password is incorrect'
      } as ApiResponse);
      return;
    }

    // Soft delete
    user.isActive = false;
    user.deletedAt = new Date();
    // No more notifications to the devices of a deleted account.
    (user as any).pushTokens = [];
    (user as any).presence = { online: false, lastSeenAt: new Date() };
    await user.save();

    res.status(200).json({
      success: true,
      data: { message: 'Account deleted successfully' }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error deleting account'
    } as ApiResponse);
  }
};

// Export user data
export const exportData = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user?.id;
    const user = await User.findById(userId).select('-password').lean();

    if (!user) {
      res.status(404).json({
        success: false,
        error: 'User not found'
      } as ApiResponse);
      return;
    }

    // Bookings and reviews are stored in their own collections (not on the user).
    const [bookings, reviews] = await Promise.all([
      Booking.find({ userId }).sort({ createdAt: -1 }).lean(),
      Review.find({ userId }).sort({ createdAt: -1 }).lean(),
    ]);

    res.status(200).json({
      success: true,
      data: { user, bookings, reviews, exportedAt: new Date().toISOString() }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error exporting data'
    } as ApiResponse);
  }
};

export const userController = {
  getUsers,
  getUserById,
  updateProfile,
  changePassword,
  getSettings,
  updatePresence,
  registerPushToken,
  removePushToken,
  updateSettings,
  deleteAccount,
  exportData
};
