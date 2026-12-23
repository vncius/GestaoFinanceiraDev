import { Request, Response } from 'express';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/audit-log.types';
import { createApiTokenSchema } from './api-tokens.schemas';
import { ApiTokenOwner, ApiTokensService } from './api-tokens.service';

function ownerOf(req: Request): ApiTokenOwner {
  return { userId: req.userId, tenantId: req.tenantId, sessionVersion: req.sessionVersion };
}

export class ApiTokensController {
  constructor(
    private readonly service: ApiTokensService,
    private readonly auditLog: AuditLogService,
  ) {}

  // Só o id: o nome é texto livre do usuário e o token nunca sai da resposta.
  private audit(req: Request, action: AuditLogAction, details: Record<string, string | number>): Promise<void> {
    return this.auditLog.record({
      action,
      tenantId: req.tenantId,
      userId: req.userId,
      ip: req.clientIp,
      userAgent: req.get('user-agent'),
      details,
    });
  }

  async list(req: Request, res: Response): Promise<void> {
    res.json(await this.service.list(ownerOf(req)));
  }

  async create(req: Request, res: Response): Promise<void> {
    const input = createApiTokenSchema.parse(req.body);
    const created = await this.service.create(ownerOf(req), input);
    await this.audit(req, 'api_token_created', {
      tokenId: created.apiToken.id,
      scopes: input.scopes.join(','),
      expiresInDays: input.expiresInDays,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(created);
  }

  async revoke(req: Request, res: Response): Promise<void> {
    const revoked = await this.service.revoke(ownerOf(req), req.params.id);
    if (revoked) await this.audit(req, 'api_token_revoked', { tokenId: req.params.id });
    res.status(204).send();
  }
}
