import { Router } from 'express';
import { bookingController } from '../controllers/bookingController';
import { authMiddleware, roleMiddleware } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { createBookingSchema } from '../utils/validationSchemas';

const router = Router();

// All booking routes require authentication
router.use(authMiddleware);

// Routes
router.get('/', bookingController.getBookings);
// Hosts and providers publish offers; only clients (and admins) can book them.
router.post('/', roleMiddleware(['CLIENT', 'GUEST', 'ADMIN']), validateRequest(createBookingSchema), bookingController.createBooking);
router.get('/:id', bookingController.getBookingById);
router.put('/:id', bookingController.updateBooking);
router.patch('/:id/cancel', bookingController.cancelBooking);
// Confirmation is done by the host/provider (provider routes) or an admin, never by the client.
router.patch('/:id/confirm', roleMiddleware(['ADMIN']), bookingController.confirmBooking);

export default router;
