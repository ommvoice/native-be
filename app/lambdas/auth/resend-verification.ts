import middy from '@middy/core';
import httpJsonBodyParser from '@middy/http-json-body-parser';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { AuthService } from '../../services/auth.service';
import { UserRepository } from '../../repositories/user.repository';
import { bodyValidator } from '../../shared/middleware/body-validator';
import { errorHandler } from '../../shared/middleware/error-handler';
import { resendVerificationSchema } from '../../schemas/auth.schema';
import { ok } from '../../shared/utils/response';
import type { ResendVerificationDto } from '../../dtos/auth.dto';

/** POST /auth/resend-verification — emails a fresh sign-up confirmation code. */
const baseHandler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const dto     = event.body as unknown as ResendVerificationDto;
  const service = new AuthService(new UserRepository());
  await service.resendVerification(dto.email);
  // Same response whether or not the account exists — see AuthService.resendVerification().
  return ok({ message: 'If this email needs verifying, a new code has been sent.' });
};

export const handler = middy(baseHandler)
  .use(httpJsonBodyParser())
  .use(bodyValidator(resendVerificationSchema))
  .use(errorHandler());
