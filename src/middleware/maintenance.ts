import { NextFunction, Request, Response } from 'express';
import { getOptionalUser } from './auth';
import { getPlatformSettings } from '../utils/platformSettings';

// Still allowed during maintenance, so admins can sign in and switch it off.
const ALWAYS_OPEN = ['/api/auth/login', '/api/auth/google', '/api/auth/refresh-token', '/api/auth/logout', '/api/auth/forgot-password', '/api/auth/reset-password'];

/**
 * Maintenance mode: browsing (GET) keeps working, but every change
 * (booking, sign-up, publishing...) is refused for everyone but admins.
 */
export const maintenanceGuard = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    if (ALWAYS_OPEN.some((p) => req.originalUrl.split('?')[0] === p)) return next();
    const settings = await getPlatformSettings();
    if (!settings.general.maintenanceMode) return next();
    const user = await getOptionalUser(req);
    if (user?.role === 'ADMIN') return next();
    res.status(503).json({
      success: false,
      code: 'MAINTENANCE',
      error: settings.general.maintenanceMessage || 'The platform is under maintenance. Please try again later.',
    });
  } catch {
    next();
  }
};
