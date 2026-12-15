import { beforeEach, describe, expect, it } from 'vitest';
import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { handler } from '../pre-signup';
import { resetSignupKeyCache } from '../../../shared/config/secrets';

const event = (triggerSource: string, clientMetadata?: Record<string, string>) =>
  ({
    triggerSource,
    callerContext: { clientId: 'client' },
    request: { userAttributes: { email: 'a@b.com' }, clientMetadata },
    response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
  }) as unknown as PreSignUpTriggerEvent;

beforeEach(() => {
  delete process.env['SIGNUP_KEY_SECRET_ID'];
  process.env['SIGNUP_KEY'] = 'right-key';
  resetSignupKeyCache();
});

describe('PreSignUp trigger', () => {
  it('lets a SignUp with the backend key through, still unconfirmed', async () => {
    const out = await handler(event('PreSignUp_SignUp', { signupKey: 'right-key' }));
    expect(out.response.autoConfirmUser).toBe(false);
    expect(out.response.autoVerifyEmail).toBe(false);
  });

  it('rejects a direct SignUp with no key', async () => {
    await expect(handler(event('PreSignUp_SignUp'))).rejects.toThrow('Sign-up is not allowed');
  });

  it('rejects a SignUp with the wrong key', async () => {
    await expect(handler(event('PreSignUp_SignUp', { signupKey: 'guess' }))).rejects.toThrow();
  });

  it('rejects everything when no key is configured', async () => {
    process.env['SIGNUP_KEY'] = '';
    resetSignupKeyCache();
    await expect(handler(event('PreSignUp_SignUp', { signupKey: '' }))).rejects.toThrow();
  });

  it('lets AdminCreateUser through (needs IAM anyway)', async () => {
    await expect(handler(event('PreSignUp_AdminCreateUser'))).resolves.toBeTruthy();
  });
});
