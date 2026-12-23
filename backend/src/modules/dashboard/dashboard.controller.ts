import { Request, Response } from 'express';
import { DashboardService } from './dashboard.service';
import { dashboardQuerySchema } from './dashboard.schemas';
import { resolveTimeZone, TIME_ZONE_HEADER } from '../../shared/utils/user-day.utils';

export class DashboardController {
  constructor(private readonly service: DashboardService) {}

  async getDashboard(req: Request, res: Response): Promise<void> {
    const query = dashboardQuerySchema.parse(req.query);
    const data = await this.service.getDashboard(
      req.tenantId,
      query,
      undefined,
      resolveTimeZone(req.get(TIME_ZONE_HEADER)),
    );
    res.json(data);
  }
}
