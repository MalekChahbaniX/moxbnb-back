import { Router, Request, Response } from 'express';
import { getPlatformSettings, publicPlatformSettings } from '../utils/platformSettings';

const router = Router();

// Public: the apps read it before login (maintenance banner, sign-up switch, password rule).
router.get('/public', async (_req: Request, res: Response) => {
  try {
    res.json({ success: true, data: publicPlatformSettings(await getPlatformSettings()) });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
