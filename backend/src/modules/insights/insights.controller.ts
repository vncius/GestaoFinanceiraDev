import { Request, Response } from 'express';
import { resolveTimeZone, TIME_ZONE_HEADER } from '../../shared/utils/user-day.utils';
import { categoriesInsightQuerySchema, recurringInsightQuerySchema } from './insights.schemas';
import { InsightsService } from './insights.service';

export class InsightsController {
  constructor(private readonly service: InsightsService) {}

  async getCategories(req: Request, res: Response): Promise<void> {
    const query = categoriesInsightQuerySchema.parse(req.query);
    res.json(await this.service.getCategories(req.tenantId, query, resolveTimeZone(req.get(TIME_ZONE_HEADER))));
  }

  async getRecurring(req: Request, res: Response): Promise<void> {
    const query = recurringInsightQuerySchema.parse(req.query);
    res.json(await this.service.getRecurring(req.tenantId, query, resolveTimeZone(req.get(TIME_ZONE_HEADER))));
  }
}
