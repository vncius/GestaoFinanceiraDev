import { Request, Response } from 'express';
import { TransfersService } from './transfers.service';
import {
  createTransferSchema,
  settleTransferSchema,
  transferScopeQuerySchema,
  updateTransferSchema,
} from './transfers.schemas';
import { paymentDateSchema } from '../cash-flow/cash-flow.schemas';
import { resolveTimeZone, TIME_ZONE_HEADER } from '../../shared/utils/user-day.utils';

export class TransfersController {
  constructor(private readonly service: TransfersService) {}

  async createTransfer(req: Request, res: Response): Promise<void> {
    const input = createTransferSchema.parse(req.body);
    const pair = await this.service.createTransfer(req.tenantId, input, resolveTimeZone(req.get(TIME_ZONE_HEADER)));
    res.status(201).json(pair);
  }

  async updateTransfer(req: Request, res: Response): Promise<void> {
    const input = updateTransferSchema.parse(req.body);
    const { scope } = transferScopeQuerySchema.parse(req.query);
    const timeZone = resolveTimeZone(req.get(TIME_ZONE_HEADER));
    const pair = await this.service.updateTransfer(req.params.transferGroupId, req.tenantId, input, scope, timeZone);
    res.json(pair);
  }

  async deleteTransfer(req: Request, res: Response): Promise<void> {
    const { scope } = transferScopeQuerySchema.parse(req.query);
    await this.service.deleteTransfer(req.params.transferGroupId, req.tenantId, scope);
    res.status(204).send();
  }

  async settleTransfer(req: Request, res: Response): Promise<void> {
    const input = settleTransferSchema.parse(req.body);
    const timeZone = resolveTimeZone(req.get(TIME_ZONE_HEADER));
    const pair = await this.service.settleTransfer(req.params.transferGroupId, req.tenantId, input?.actualDate, timeZone);
    res.json(pair);
  }

  async setPaymentDate(req: Request, res: Response): Promise<void> {
    const { actualDate } = paymentDateSchema.parse(req.body);
    const timeZone = resolveTimeZone(req.get(TIME_ZONE_HEADER));
    res.json(await this.service.setPaymentDate(req.params.transferGroupId, req.tenantId, actualDate, timeZone));
  }

  async revertTransfer(req: Request, res: Response): Promise<void> {
    const pair = await this.service.revertTransfer(req.params.transferGroupId, req.tenantId);
    res.json(pair);
  }
}
