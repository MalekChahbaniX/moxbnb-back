import { Router } from 'express';
import { authMiddleware } from '../middleware/auth';
import { roleMiddleware } from '../middleware/auth';
import { paymentController } from '../controllers/paymentController';
import { validateRequest } from '../middleware/validation';
import { onlinePaymentEnabled } from '../utils/platformSettings';
import { createPaymentIntentSchema, confirmPaymentSchema, refundPaymentSchema } from '../utils/validationSchemas';

const router = Router();

// All payment routes require authentication except webhooks
router.use((req, res, next) => {
  if (req.path.includes('/webhook')) {
    next();
  } else {
    authMiddleware(req, res, next);
  }
});

// Routes
router.get('/providers', paymentController.getAvailableProviders);
// While online payment is switched off, answer the same way whatever the request holds.
const requireOnlinePayment = (_req: any, res: any, next: any) => {
  if (onlinePaymentEnabled()) return next();
  res.status(503).json({ success: false, code: 'PAYMENT_UNAVAILABLE', error: 'Online payment is not available yet' });
};

router.post('/create-intent', requireOnlinePayment, validateRequest(createPaymentIntentSchema), paymentController.createPaymentIntent);
router.post('/confirm', validateRequest(confirmPaymentSchema), paymentController.confirmPayment);
router.get('/history', paymentController.getPaymentHistory);
router.get('/booking/:bookingId', paymentController.getPaymentDetails);

// Admin only routes
router.post('/refund', roleMiddleware(['ADMIN']), validateRequest(refundPaymentSchema), paymentController.processRefund);

// Webhook endpoints (no auth required)
router.post('/webhook/:provider', paymentController.handleWebhook);

export default router;
