import { createHash, timingSafeEqual } from 'node:crypto';
import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { signupKey } from '../../shared/config/secrets';

/**
 * Cognito PreSignUp trigger: only our backend may call SignUp.
 *
 * The user pool has self sign-up enabled (needed for Cognito's own UNCONFIRMED status and 6-digit
 * confirmation code), which also opens the public SignUp API to anyone holding the app client id.
 * AuthService.register() passes the shared key as ClientMetadata.signupKey; any SignUp without
 * the right key is rejected here, so every account still goes through /onboard-parents (pilot-area
 * check, parent record).
 *
 * Never sets autoConfirmUser / autoVerifyEmail: users stay UNCONFIRMED until they enter the code.
 * AdminCreateUser (PreSignUp_AdminCreateUser) needs IAM credentials, so it is let through.
 *
 * Wired directly on the user pool (CognitoStack), not through the lambda registry.
 */
export const handler = async (event: PreSignUpTriggerEvent): Promise<PreSignUpTriggerEvent> => {
  if (event.triggerSource !== 'PreSignUp_SignUp') return event;

  const expected = await signupKey();
  const provided = event.request.clientMetadata?.['signupKey'] ?? '';

  if (!expected || !sameKey(provided, expected)) {
    console.warn('PreSignUp rejected: missing or wrong signup key', { clientId: event.callerContext.clientId });
    // Cognito returns this to the caller as UserLambdaValidationException.
    throw new Error('Sign-up is not allowed');
  }
  return event;
};

/** Constant-time compare (hashing first makes the lengths equal). */
function sameKey(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}
