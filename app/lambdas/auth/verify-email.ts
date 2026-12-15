import middy from '@middy/core';
import httpJsonBodyParser from '@middy/http-json-body-parser';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { AuthService } from '../../services/auth.service';
import { UserRepository } from '../../repositories/user.repository';
import { bodyValidator } from '../../shared/middleware/body-validator';
import { errorHandler } from '../../shared/middleware/error-handler';
import { verifyEmailSchema } from '../../schemas/auth.schema';
import { ok } from '../../shared/utils/response';
import type { VerifyEmailDto } from '../../dtos/auth.dto';

/** POST /auth/verify-email — confirms a new account with the 6-digit code emailed at sign-up. */
const baseHandler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const dto     = event.body as unknown as VerifyEmailDto;
  const service = new AuthService(new UserRepository());
  await service.confirmSignup(dto.email, dto.code);
  return ok({ message: 'Your email has been verified.' });
};

export const handler = middy(baseHandler)
  .use(httpJsonBodyParser())
  .use(bodyValidator(verifyEmailSchema))
  .use(errorHandler());
