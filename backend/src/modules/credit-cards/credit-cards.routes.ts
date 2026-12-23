import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/async-handler';
import { auditLogService, controllers } from '../../container';
import { createAuditAction } from '../../shared/middlewares/audit.middleware';
import { importLimiter } from '../../shared/middlewares/rate-limits';

const router = Router();
const controller = controllers.creditCards;
const invoiceImportController = controllers.creditCardInvoiceImport;
const audit = createAuditAction(auditLogService);

// cards CRUD
router.get('/', asyncHandler((req, res) => controller.findAll(req, res)));
// compras das faturas do mês, de todos os cartões
router.get('/items', asyncHandler((req, res) => controller.getMonthItems(req, res)));
router.post('/', asyncHandler((req, res) => controller.create(req, res)));
router.put('/:id', asyncHandler((req, res) => controller.update(req, res)));
router.delete('/:id', asyncHandler((req, res) => controller.remove(req, res)));

// card flow
router.get('/:id/flow', asyncHandler((req, res) => controller.getCardFlow(req, res)));

// entries
router.post('/:id/entries', asyncHandler((req, res) => controller.createEntry(req, res)));
router.put('/:id/entries/:entryId', asyncHandler((req, res) => controller.updateEntry(req, res)));
router.delete('/:id/entries/:entryId', asyncHandler((req, res) => controller.deleteEntry(req, res)));

// invoices
router.post('/:id/invoices/:invoiceId/pay', asyncHandler((req, res) => controller.payInvoice(req, res)));
router.post('/:id/invoices/:invoiceId/revert', asyncHandler((req, res) => controller.revertInvoice(req, res)));
router.put('/:id/invoices/:invoiceId/payment-date', asyncHandler((req, res) => controller.setInvoicePaymentDate(req, res)));

// importação de fatura via OFX
router.post('/:id/invoice-import/parse', importLimiter, asyncHandler((req, res) => invoiceImportController.parse(req, res)));
router.post('/:id/invoice-import/confirm', importLimiter, audit('invoice_imported'), asyncHandler((req, res) => invoiceImportController.confirm(req, res)));

export default router;
