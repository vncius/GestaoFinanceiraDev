import { Request, Response } from 'express';
import { AccountsService } from './accounts.service';
import { AccountClosingService } from './account-closing.service';
import { AccountResetService } from './account-reset.service';
import { BalanceUpdatesService } from './balance-updates.service';
import {
  balanceUpdatePreviewQuerySchema,
  balanceUpdateSchema,
  createAccountSchema,
  resetAccountSchema,
  updateAccountSchema,
} from './accounts.schemas';
import { resolveTimeZone, TIME_ZONE_HEADER } from '../../shared/utils/user-day.utils';

const timeZoneOf = (req: Request): string => resolveTimeZone(req.get(TIME_ZONE_HEADER));

export class AccountsController {
  constructor(
    private readonly service: AccountsService,
    private readonly closingService: AccountClosingService,
    private readonly balanceUpdates: BalanceUpdatesService,
    private readonly resetService: AccountResetService,
  ) {}

  async findAll(req: Request, res: Response): Promise<void> {
    const accounts = await this.service.findAll(req.tenantId);
    res.json(accounts);
  }

  async findById(req: Request, res: Response): Promise<void> {
    const account = await this.service.findById(req.params.id, req.tenantId);
    res.json(account);
  }

  async create(req: Request, res: Response): Promise<void> {
    const input = createAccountSchema.parse(req.body);
    const account = await this.service.create(req.tenantId, input);
    res.status(201).json(account);
  }

  async update(req: Request, res: Response): Promise<void> {
    const input = updateAccountSchema.parse(req.body);
    const account = await this.service.update(req.params.id, input, req.tenantId);
    res.json(account);
  }

  async findInactive(req: Request, res: Response): Promise<void> {
    res.json(await this.closingService.findInactive(req.tenantId));
  }

  async getClosing(req: Request, res: Response): Promise<void> {
    res.json(await this.closingService.getClosing(req.params.id, req.tenantId));
  }

  async close(req: Request, res: Response): Promise<void> {
    res.json(await this.closingService.close(req.params.id, req.tenantId));
  }

  async reopen(req: Request, res: Response): Promise<void> {
    res.json(await this.closingService.reopen(req.params.id, req.tenantId));
  }

  async getReset(req: Request, res: Response): Promise<void> {
    res.json(await this.resetService.getBlockers(req.params.id, req.tenantId));
  }

  async reset(req: Request, res: Response): Promise<void> {
    resetAccountSchema.parse(req.body);
    res.json(await this.resetService.reset(req.params.id, req.tenantId));
  }

  // ─── Atualizações de saldo de uma reserva ──────────────────────────────────

  async getBalanceHistory(req: Request, res: Response): Promise<void> {
    res.json(await this.balanceUpdates.getHistory(req.params.id, req.tenantId, timeZoneOf(req)));
  }

  async previewBalanceUpdate(req: Request, res: Response): Promise<void> {
    const { date, updateId } = balanceUpdatePreviewQuerySchema.parse(req.query);
    res.json(await this.balanceUpdates.preview(req.params.id, req.tenantId, date, updateId, timeZoneOf(req)));
  }

  async createBalanceUpdate(req: Request, res: Response): Promise<void> {
    const input = balanceUpdateSchema.parse(req.body);
    res.status(201).json(await this.balanceUpdates.create(req.params.id, req.tenantId, input, timeZoneOf(req)));
  }

  async updateBalanceUpdate(req: Request, res: Response): Promise<void> {
    const input = balanceUpdateSchema.parse(req.body);
    const { id, updateId } = req.params;
    res.json(await this.balanceUpdates.update(id, updateId, req.tenantId, input, timeZoneOf(req)));
  }

  async deleteBalanceUpdate(req: Request, res: Response): Promise<void> {
    await this.balanceUpdates.remove(req.params.id, req.params.updateId, req.tenantId);
    res.status(204).send();
  }
}
