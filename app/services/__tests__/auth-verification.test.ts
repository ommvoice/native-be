import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── Cognito client mocked: every command records its name + input; `send` is scripted per test ────
const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-cognito-identity-provider', () => {
  const cmd = (name: string) =>
    class { readonly name = name; constructor(public input: unknown) {} };
  return {
    CognitoIdentityProviderClient: vi.fn(function () { return { send }; }),
    AdminDeleteUserCommand:        cmd('AdminDeleteUser'),
    AdminGetUserCommand:           cmd('AdminGetUser'),
    AdminInitiateAuthCommand:      cmd('AdminInitiateAuth'),
    AdminUserGlobalSignOutCommand: cmd('AdminUserGlobalSignOut'),
    ConfirmForgotPasswordCommand:  cmd('ConfirmForgotPassword'),
    ConfirmSignUpCommand:          cmd('ConfirmSignUp'),
    ForgotPasswordCommand:         cmd('ForgotPassword'),
    ResendConfirmationCodeCommand: cmd('ResendConfirmationCode'),
    RevokeTokenCommand:            cmd('RevokeToken'),
    SignUpCommand:                 cmd('SignUp'),
    UserStatusType:                { UNCONFIRMED: 'UNCONFIRMED', CONFIRMED: 'CONFIRMED' },
  };
});
vi.mock('aws-jwt-verify', () => ({ CognitoJwtVerifier: { create: () => ({ verify: vi.fn(async () => ({ sub: 'sub-1' })) }) } }));

import { AuthService } from '../auth.service';
import { AppError } from '../../shared/errors/app-error';
import { resetSignupKeyCache } from '../../shared/config/secrets';

const cognitoError = (name: string, message = name) => Object.assign(new Error(message), { name });
const userRepo = { upsertBySub: vi.fn(async (sub: string, email: string) => ({ id: 'u-1', sub, email })) };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const service = () => new AuthService(userRepo as any);

async function expectAppError(p: Promise<unknown>, status: number, code?: string) {
  const err = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).statusCode).toBe(status);
  expect((err as AppError).code).toBe(code);
}

beforeEach(() => {
  send.mockReset();
  userRepo.upsertBySub.mockClear();
  process.env['COGNITO_USER_POOL_ID'] = 'pool';
  process.env['COGNITO_CLIENT_ID'] = 'client';
  process.env['SIGNUP_KEY'] = 'test-signup-key';
  delete process.env['SIGNUP_KEY_SECRET_ID'];
  resetSignupKeyCache();
});

describe('register (SignUp, unconfirmed until the code is entered)', () => {
  it('calls SignUp with the signup key, upserts the user and returns no tokens', async () => {
    send.mockResolvedValueOnce({ UserSub: 'sub-new' });
    const result = await service().register('a@b.com', 'Password123!x');

    const [command] = send.mock.calls[0]!;
    expect(command.name).toBe('SignUp');
    expect(command.input).toMatchObject({ ClientId: 'client', Username: 'a@b.com', ClientMetadata: { signupKey: 'test-signup-key' } });
    expect(userRepo.upsertBySub).toHaveBeenCalledWith('sub-new', 'a@b.com');
    expect(result).toEqual({ user: { id: 'u-1', sub: 'sub-new', email: 'a@b.com' }, requiresVerification: true });
    expect(result).not.toHaveProperty('token');
  });

  it('duplicate email that is still unconfirmed → 409 EMAIL_NOT_VERIFIED', async () => {
    send.mockRejectedValueOnce(cognitoError('UsernameExistsException'));
    send.mockResolvedValueOnce({ UserStatus: 'UNCONFIRMED' });
    await expectAppError(service().register('a@b.com', 'Password123!x'), 409, 'EMAIL_NOT_VERIFIED');
  });

  it('duplicate email that is confirmed → plain 409', async () => {
    send.mockRejectedValueOnce(cognitoError('UsernameExistsException'));
    send.mockResolvedValueOnce({ UserStatus: 'CONFIRMED' });
    await expectAppError(service().register('a@b.com', 'Password123!x'), 409, undefined);
  });

  it('code email undeliverable → removes the new user and returns 400', async () => {
    send.mockRejectedValueOnce(cognitoError('CodeDeliveryFailureException'));
    send.mockResolvedValueOnce({}); // AdminDeleteUser
    await expectAppError(service().register('typo@gmai.com', 'Password123!x'), 400);
    const [deleteCommand] = send.mock.calls[1]!;
    expect(deleteCommand.name).toBe('AdminDeleteUser');
    expect(deleteCommand.input).toMatchObject({ Username: 'typo@gmai.com' });
    expect(userRepo.upsertBySub).not.toHaveBeenCalled();
  });

  it('password rejected by Cognito → 400', async () => {
    send.mockRejectedValueOnce(cognitoError('InvalidPasswordException'));
    await expectAppError(service().register('a@b.com', 'weak'), 400);
  });
});

describe('login', () => {
  it('unconfirmed user → 403 EMAIL_NOT_VERIFIED (not a 500)', async () => {
    send.mockRejectedValueOnce(cognitoError('UserNotConfirmedException'));
    await expectAppError(service().login('a@b.com', 'pw'), 403, 'EMAIL_NOT_VERIFIED');
  });

  it('wrong password → 401', async () => {
    send.mockRejectedValueOnce(cognitoError('NotAuthorizedException'));
    await expectAppError(service().login('a@b.com', 'pw'), 401);
  });
});

describe('confirmSignup', () => {
  it('sends ConfirmSignUp with the code', async () => {
    send.mockResolvedValueOnce({});
    await service().confirmSignup('a@b.com', '123456');
    const [command] = send.mock.calls[0]!;
    expect(command.name).toBe('ConfirmSignUp');
    expect(command.input).toEqual({ ClientId: 'client', Username: 'a@b.com', ConfirmationCode: '123456' });
  });

  it.each([
    ['CodeMismatchException', 400],
    ['ExpiredCodeException', 400],
    ['TooManyFailedAttemptsException', 429],
    ['LimitExceededException', 429],
  ])('%s → %i', async (name, status) => {
    send.mockRejectedValueOnce(cognitoError(name));
    await expectAppError(service().confirmSignup('a@b.com', '123456'), status);
  });

  it('already confirmed counts as success', async () => {
    send.mockRejectedValueOnce(cognitoError('NotAuthorizedException', 'User cannot be confirmed. Current status is CONFIRMED'));
    await expect(service().confirmSignup('a@b.com', '123456')).resolves.toBeUndefined();
  });
});

describe('resendVerification', () => {
  it('sends ResendConfirmationCode', async () => {
    send.mockResolvedValueOnce({});
    await service().resendVerification('a@b.com');
    expect(send.mock.calls[0]![0].name).toBe('ResendConfirmationCode');
  });

  it('unknown or already-confirmed user → same silent success', async () => {
    send.mockRejectedValueOnce(cognitoError('UserNotFoundException'));
    await expect(service().resendVerification('x@b.com')).resolves.toBeUndefined();
    send.mockRejectedValueOnce(cognitoError('InvalidParameterException', 'User is already confirmed.'));
    await expect(service().resendVerification('a@b.com')).resolves.toBeUndefined();
  });

  it('throttled → 429', async () => {
    send.mockRejectedValueOnce(cognitoError('LimitExceededException'));
    await expectAppError(service().resendVerification('a@b.com'), 429);
  });
});
