import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/async-handler';
import { auditLogService, controllers } from '../../container';
import { createAuditAction } from '../../shared/middlewares/audit.middleware';
import { destructiveLimiter } from '../../shared/middlewares/rate-limits';

const router = Router();
const controller = controllers.accounts;
const audit = createAuditAction(auditLogService);

router.get('/', asyncHandler((req, res) => controller.findAll(req, res)));
router.get('/inactive', asyncHandler((req, res) => controller.findInactive(req, res)));
router.get('/:id', asyncHandler((req, res) => controller.findById(req, res)));
router.post('/', asyncHandler((req, res) => controller.create(req, res)));
router.put('/:id', asyncHandler((req, res) => controller.update(req, res)));
router.get('/:id/closing', asyncHandler((req, res) => controller.getClosing(req, res)));
router.post('/:id/close', asyncHandler((req, res) => controller.close(req, res)));
router.post('/:id/reopen', asyncHandler((req, res) => controller.reopen(req, res)));
router.get('/:id/reset', asyncHandler((req, res) => controller.getReset(req, res)));
router.post('/:id/reset', destructiveLimiter, audit('financial_account_reset'), asyncHandler((req, res) => controller.reset(req, res)));
router.get('/:id/balance-updates', asyncHandler((req, res) => controller.getBalanceHistory(req, res)));
router.get('/:id/balance-updates/preview', asyncHandler((req, res) => controller.previewBalanceUpdate(req, res)));
router.post('/:id/balance-updates', asyncHandler((req, res) => controller.createBalanceUpdate(req, res)));
router.put('/:id/balance-updates/:updateId', asyncHandler((req, res) => controller.updateBalanceUpdate(req, res)));
router.delete('/:id/balance-updates/:updateId', asyncHandler((req, res) => controller.deleteBalanceUpdate(req, res)));

export default router;
