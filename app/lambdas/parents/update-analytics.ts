import middy from '@middy/core';
import httpJsonBodyParser from '@middy/http-json-body-parser';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { ParentService } from '../../services/parent.service';
import { ParentRepository } from '../../repositories/parent.repository';
import { InterestRepository } from '../../repositories/interest.repository';
import { ChildRepository } from '../../repositories/child.repository';
import { bodyValidator } from '../../shared/middleware/body-validator';
import { errorHandler } from '../../shared/middleware/error-handler';
import { updateAnalyticsSchema } from '../../schemas/parent.schema';
import type { UpdateAnalyticsDto } from '../../dtos/parent.dto';
import { ok } from '../../shared/utils/response';
import { resolveParentId } from '../../shared/auth/current-parent';

/** PUT /parents/{id}/analytics { analyticsEnabled } — the account's "Allow app usage analytics"
 * choice (Settings → Privacy). The app reads it back from GET /users/me (parent.analyticsEnabled). */
const baseHandler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const id                   = await resolveParentId(event, event.pathParameters?.['id']);
  const { analyticsEnabled } = event.body as unknown as UpdateAnalyticsDto;
  const service              = new ParentService(new ParentRepository(), new InterestRepository(), new ChildRepository());
  return ok(await service.updateAnalyticsEnabled(id, analyticsEnabled));
};

export const handler = middy(baseHandler)
  .use(httpJsonBodyParser())
  .use(bodyValidator(updateAnalyticsSchema))
  .use(errorHandler());
