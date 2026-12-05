import { Request, Response } from 'express';
import { getPlatformSettings } from '../utils/platformSettings';
import jwt, { SignOptions } from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { User } from '../models';
import { config } from '../config/config';
import { ApiResponse } from '../types';
import { emailService } from '../services/emailService';
import { logger } from '../utils/logger';

const googleClient = new OAuth2Client();

const createTokens = (user: any) => ({
  token: jwt.sign(
    { id: user._id, email: user.email, role: user.role },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn } as jwt.SignOptions
  ),
  refreshToken: jwt.sign(
    { id: user._id },
    config.jwt.refreshSecret,
    { expiresIn: config.jwt.refreshExpiresIn } as jwt.SignOptions
  )
});

const publicUser = (user: any) => ({
  id: user._id,
  email: user.email,
  firstName: user.firstName,
  lastName: user.lastName,
  role: user.role,
  isVerified: user.isVerified,
  avatar: user.avatar
});

const issueVerificationEmail = async (user: any): Promise<void> => {
  const verificationToken = crypto.randomBytes(32).toString('hex');
  user.verificationTokenHash = crypto.createHash('sha256').update(verificationToken).digest('hex');
  user.verificationTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await user.save();
  await emailService.sendEmailVerificationEmail(user.email, verificationToken);
};

export const googleConfig = async (_req: Request, res: Response): Promise<void> => {
  res.status(200).json({
    success: true,
    data: { webClientId: config.apiKeys.googleClientId || null },
  } as ApiResponse);
};

export const register = async (req: Request, res: Response): Promise<void> => {
  try {
    const { 
      email, 
      password, 
      firstName, 
      lastName, 
      phone, 
      role = 'CLIENT',
      // Provider specific fields
      serviceTypes,
      companyName,
      specialization,
      experience,
      // Host specific fields
      propertyTypes,
      address,
      city,
      description
    } = req.body;

    const settings = await getPlatformSettings();
    if (!settings.general.allowRegistrations) {
      res.status(403).json({
        success: false,
        code: 'REGISTRATIONS_CLOSED',
        error: 'New registrations are temporarily closed'
      } as ApiResponse);
      return;
    }
    const minLength = settings.security.passwordMinLength;
    if (typeof password !== 'string' || password.length < minLength) {
      res.status(400).json({
        success: false,
        code: 'PASSWORD_TOO_SHORT',
        minLength,
        error: `Password must be at least ${minLength} characters long`
      } as ApiResponse);
      return;
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      res.status(400).json({
        success: false,
        error: 'User with this email already exists'
      } as ApiResponse);
      return;
    }

    // Self-registration can only create client, host or provider accounts.
    // Admin (and any other) roles are granted by an admin, never at sign-up.
    const requestedRole = String(role || 'CLIENT').toUpperCase();
    const safeRole = ['CLIENT', 'HOST', 'PROVIDER'].includes(requestedRole) ? requestedRole : 'CLIENT';

    // Create new user with all fields
    const userData: any = {
      email,
      password,
      firstName,
      lastName,
      phone,
      role: safeRole
    };

    // Add provider specific fields if present
    if (serviceTypes) userData.serviceTypes = serviceTypes;
    if (companyName) userData.companyName = companyName;
    if (specialization) userData.specialization = specialization;
    if (experience) userData.experience = experience;

    // Add host specific fields if present
    if (propertyTypes) userData.propertyTypes = propertyTypes;
    if (address) userData.address = address;
    if (city) userData.city = city;
    if (description) userData.description = description;

    const user = new User(userData);

    await user.save();

    try {
      await issueVerificationEmail(user);
    } catch (error) {
      // Account creation should not fail after the user has been saved.
      logger.error('Registration succeeded but verification email could not be sent', error);
    }

    // Generate JWT token
    const token = jwt.sign(
      { id: user._id, email: user.email, role: user.role },
      config.jwt.secret,
      { expiresIn: config.jwt.expiresIn } as jwt.SignOptions
    );

    const refreshToken = jwt.sign(
      { id: user._id },
      config.jwt.refreshSecret,
      { expiresIn: config.jwt.refreshExpiresIn } as jwt.SignOptions
    );

    res.status(201).json({
      success: true,
      data: {
        token,
        refreshToken,
        user: {
          id: user._id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          isVerified: user.isVerified
        }
      }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error during registration'
    } as ApiResponse);
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;

    // Find user with password
    const user = await User.findOne({ email }).select('+password');
    if (!user) {
      res.status(401).json({
        success: false,
        error: 'Invalid email or password'
      } as ApiResponse);
      return;
    }

    // Check if user is active
    if (!user.isActive) {
      res.status(401).json({
        success: false,
        error: 'Account is deactivated'
      } as ApiResponse);
      return;
    }

    // Compare password
    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      res.status(401).json({
        success: false,
        error: 'Invalid email or password'
      } as ApiResponse);
      return;
    }

    // Generate JWT token
    const token = jwt.sign(
      { id: user._id, email: user.email, role: user.role },
      config.jwt.secret,
      { expiresIn: config.jwt.expiresIn } as jwt.SignOptions
    );

    const refreshToken = jwt.sign(
      { id: user._id },
      config.jwt.refreshSecret,
      { expiresIn: config.jwt.refreshExpiresIn } as jwt.SignOptions
    );

    res.status(200).json({
      success: true,
      data: {
        token,
        refreshToken,
        user: {
          id: user._id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          isVerified: user.isVerified,
          avatar: user.avatar
        }
      }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error during login'
    } as ApiResponse);
  }
};

export const googleLogin = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!config.apiKeys.googleClientId) {
      res.status(503).json({ success: false, error: 'Google sign-in is not configured' } as ApiResponse);
      return;
    }

    const { idToken } = req.body;
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: config.apiKeys.googleClientId
    });
    const payload = ticket.getPayload();

    if (!payload?.sub || !payload.email || !payload.email_verified) {
      res.status(401).json({ success: false, error: 'Google account could not be verified' } as ApiResponse);
      return;
    }

    let user = await User.findOne({ $or: [{ googleId: payload.sub }, { email: payload.email.toLowerCase() }] });
    if (!user) {
      const { general } = await getPlatformSettings();
      if (!general.allowRegistrations || general.maintenanceMode) {
        res.status(403).json({
          success: false,
          code: 'REGISTRATIONS_CLOSED',
          error: 'New registrations are temporarily closed'
        } as ApiResponse);
        return;
      }
      user = new User({
        googleId: payload.sub,
        email: payload.email.toLowerCase(),
        password: crypto.randomBytes(32).toString('hex'),
        firstName: payload.given_name || payload.name?.split(' ')[0] || 'Moxbnb',
        lastName: payload.family_name || payload.name?.split(' ').slice(1).join(' ') || 'User',
        avatar: payload.picture,
        role: 'CLIENT',
        isVerified: true
      });
      await user.save();
    } else {
      if (!user.googleId) user.googleId = payload.sub;
      if (!user.isVerified) user.isVerified = true;
      if (!user.avatar && payload.picture) user.avatar = payload.picture;
      await user.save();
    }

    if (!user.isActive) {
      res.status(401).json({ success: false, error: 'Account is deactivated' } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      data: { ...createTokens(user), user: publicUser(user) }
    } as ApiResponse);
  } catch (error: any) {
    res.status(401).json({
      success: false,
      error: error.message || 'Google sign-in failed'
    } as ApiResponse);
  }
};

export const refreshToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      res.status(401).json({
        success: false,
        error: 'Refresh token is required'
      } as ApiResponse);
      return;
    }

    const decoded = jwt.verify(refreshToken, config.jwt.refreshSecret) as any;
    const user = await User.findById(decoded.id);

    if (!user || !user.isActive) {
      res.status(401).json({
        success: false,
        error: 'Invalid refresh token'
      } as ApiResponse);
      return;
    }

    // Generate new access token
    const newToken = jwt.sign(
      { id: user._id, email: user.email, role: user.role },
      config.jwt.secret,
      { expiresIn: config.jwt.expiresIn } as jwt.SignOptions
    );

    const newRefreshToken = jwt.sign(
      { id: user._id },
      config.jwt.refreshSecret,
      { expiresIn: config.jwt.refreshExpiresIn } as jwt.SignOptions
    );

    res.status(200).json({
      success: true,
      data: {
        token: newToken,
        refreshToken: newRefreshToken
      }
    } as ApiResponse);
  } catch (error: any) {
    res.status(401).json({
      success: false,
      error: 'Invalid refresh token'
    } as ApiResponse);
  }
};

export const logout = async (req: Request, res: Response): Promise<void> => {
  try {
    // In a real implementation, you might want to blacklist the token
    // For now, we'll just return success
    res.status(200).json({
      success: true,
      message: 'Logged out successfully'
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error during logout'
    } as ApiResponse);
  }
};

export const getProfile = async (req: Request, res: Response): Promise<void> => {
  try {
    // User is already attached to request by auth middleware
    const user = (req as any).user;

    // Ensure user is defined (should be guaranteed by authMiddleware)
    if (!user) {
      res.status(401).json({
        success: false,
        error: 'User not found in request context'
      } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      data: {
        user
      }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error fetching profile'
    } as ApiResponse);
  }
};

export const updateProfile = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const updates = req.body;

    // Remove sensitive fields that shouldn't be updated directly
    delete updates.password;
    delete updates.role;
    delete updates.isVerified;
    delete updates.isActive;

    const user = await User.findByIdAndUpdate(
      userId,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!user) {
      res.status(404).json({
        success: false,
        error: 'User not found'
      } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      data: {
        user
      }
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error updating profile'
    } as ApiResponse);
  }
};

const RESET_TTL_MS = 60 * 60 * 1000; // 1 hour, as the email says
const RESET_RESEND_MS = 2 * 60 * 1000; // at most one email every 2 minutes

export const forgotPassword = async (req: Request, res: Response): Promise<void> => {
  // Same answer whether the account exists or not.
  const answer = () => res.status(200).json({
    success: true,
    message: 'If an account with that email exists, a password reset link has been sent.'
  } as ApiResponse);
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) {
      res.status(400).json({ success: false, error: 'Email is required' } as ApiResponse);
      return;
    }

    const user = await User.findOne({ email }).select('+resetPasswordExpires');
    if (!user || !user.isActive) {
      answer();
      return;
    }
    const issuedAt = user.resetPasswordExpires ? user.resetPasswordExpires.getTime() - RESET_TTL_MS : 0;
    if (Date.now() - issuedAt < RESET_RESEND_MS) {
      answer();
      return;
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    user.resetPasswordTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
    user.resetPasswordExpires = new Date(Date.now() + RESET_TTL_MS);
    await user.save();

    try {
      await emailService.sendPasswordResetEmail(user.email, resetToken);
    } catch (mailError: any) {
      logger.error(`Password reset email failed for ${user._id}: ${mailError?.message}`);
    }
    answer();
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error processing forgot password'
    } as ApiResponse);
  }
};

export const resetPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const { token, newPassword } = req.body || {};
    if (!token || typeof token !== 'string') {
      res.status(400).json({ success: false, code: 'INVALID_TOKEN', error: 'Reset token is required' } as ApiResponse);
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

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOne({
      resetPasswordTokenHash: tokenHash,
      resetPasswordExpires: { $gt: new Date() },
    }).select('+password +resetPasswordTokenHash +resetPasswordExpires');
    if (!user || !user.isActive) {
      res.status(400).json({ success: false, code: 'INVALID_TOKEN', error: 'This reset link is invalid or has expired' } as ApiResponse);
      return;
    }

    user.password = newPassword;
    user.resetPasswordTokenHash = undefined;
    user.resetPasswordExpires = undefined;
    // The link came from the user's mailbox: the address is proven.
    if (!user.isVerified) user.isVerified = true;
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Password has been reset successfully'
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error resetting password'
    } as ApiResponse);
  }
};

export const verifyEmail = async (req: Request, res: Response): Promise<void> => {
  try {
    const { token } = req.body;

    if (!token || typeof token !== 'string') {
      res.status(400).json({ success: false, error: 'Verification token is required' } as ApiResponse);
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOne({
      verificationTokenHash: tokenHash,
      verificationTokenExpires: { $gt: new Date() },
    }).select('+verificationTokenHash +verificationTokenExpires');

    if (!user) {
      res.status(400).json({ success: false, error: 'Verification token is invalid or expired' } as ApiResponse);
      return;
    }

    user.isVerified = true;
    user.verificationTokenHash = undefined;
    user.verificationTokenExpires = undefined;
    await user.save();
    
    res.status(200).json({
      success: true,
      message: 'Email verified successfully'
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error verifying email'
    } as ApiResponse);
  }
};

export const resendVerification = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email } = req.body;

    const user = await User.findOne({ email });
    if (!user) {
      res.status(404).json({
        success: false,
        error: 'User not found'
      } as ApiResponse);
      return;
    }

    if (user.isVerified) {
      res.status(400).json({
        success: false,
        error: 'Email is already verified'
      } as ApiResponse);
      return;
    }

    await issueVerificationEmail(user);
    
    res.status(200).json({
      success: true,
      message: 'Verification email has been sent'
    } as ApiResponse);
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message || 'Server error sending verification email'
    } as ApiResponse);
  }
};

export const authController = {
  register,
  login,
  googleConfig,
  googleLogin,
  refreshToken,
  logout,
  getProfile,
  updateProfile,
  forgotPassword,
  resetPassword,
  verifyEmail,
  resendVerification
};
