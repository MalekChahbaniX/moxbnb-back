import { Router } from 'express';
import { search, suggest } from '../controllers/searchController';

const router = Router();

// Public: one smart search over listings, experiences and services.
router.get('/', search);
router.get('/suggest', suggest);

export default router;
