import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/async-handler';
import { controllers } from '../../container';

const router = Router();
const controller = controllers.insights;

router.get('/categories', asyncHandler((req, res) => controller.getCategories(req, res)));

export default router;
