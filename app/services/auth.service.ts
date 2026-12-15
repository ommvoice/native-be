import {
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  AdminInitiateAuthCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
  ConfirmForgotPasswordCommand,
  ConfirmSignUpCommand,
  ForgotPasswordCommand,
  ResendConfirmationCodeCommand,
  RevokeTokenCommand,
  SignUpCommand,
  UserStatusType,
} from '@aws-sdk/client-cognito-identity-provider';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { AppError, ERROR_CODES } from '../shared/errors/app-error';
import { env } from '../shared/config/env';
import { UserRepository } from '../repositories/user.repository';
import { logger } from '../shared/utils/logger';

let _cognitoClient: CognitoIdentityProviderClient | null = null;
function getCognito() {
  if (!_cognitoClient) {
    _cognitoClient = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION ?? 'eu-west-2' });
  }
  return _cognitoClient;
}

let _verifier: ReturnType<typeof CognitoJwtVerifier.create> | null = null;
function getVerifier() {
  if (!_verifier) {
    _verifier = CognitoJwtVerifier.create({
      userPoolId: env.cognitoUserPoolId(),
      clientId:   env.cognitoClientId(),
      tokenUse:   'id',
    });
  }
  return _verifier;
}

const PASSWORD_RULE_MESSAGE =
  'Password must be at least 12 characters and include an uppercase letter, a number and a symbol.';

export class AuthService {
  constructor(private readonly userRepo: UserRepository) {}

  /**
   * Creates the Cognito account with SignUp. The user is left UNCONFIRMED and Cognito emails a
   * 6-digit code (HTML from the CustomMessage trigger); they can't log in until confirmSignup().
   * No tokens are returned. ClientMetadata.signupKey satisfies the PreSignUp trigger, which rejects
   * SignUp calls that didn't come from this backend.
   */
  async register(email: string, password: string) {
    let sub: string | undefined;
    try {
      const res = await getCognito().send(
        new SignUpCommand({
          ClientId:       env.cognitoClientId(),
          Username:       email,
          Password:       password,
          UserAttributes: [{ Name: 'email', Value: email }],
          ClientMetadata: { signupKey: await env.signupKey() },
        }),
      );
      sub = res.UserSub;
    } catch (err: unknown) {
      const name = (err as { name?: string }).name;
      if (name === 'UsernameExistsException') {
        if (await this._isUnconfirmed(email)) {
          throw new AppError(
            409,
            'An account with this email already exists but has not been verified yet. Please verify your email to continue.',
            ERROR_CODES.EMAIL_NOT_VERIFIED,
          );
        }
        throw new AppError(409, 'An account with this email already exists');
      }
      if (name === 'InvalidPasswordException') throw new AppError(400, PASSWORD_RULE_MESSAGE);
      if (name === 'CodeDeliveryFailureException') {
        // Cognito created the user but couldn't email the code (mistyped address, or SES sandbox and
        // the address isn't SES-verified). Remove it so the person can sign up again with a correct
        // email, instead of being left with an account no code can reach.
        logger.warn('Sign-up: verification code not delivered', { message: (err as Error).message });
        await this.deleteCognitoUser(email).catch((deleteErr: unknown) =>
          logger.error('Sign-up: could not remove undeliverable user', { name: (deleteErr as { name?: string }).name }));
        throw new AppError(400, "We couldn't send a verification code to this email address. Please check it and try again.");
      }
      if (name === 'TooManyRequestsException' || name === 'LimitExceededException') {
        throw new AppError(429, 'Too many sign-up attempts. Please try again later.');
      }
      throw err;
    }
    if (!sub) throw new AppError(500, 'Cognito did not return a user id');

    const user = await this.userRepo.upsertBySub(sub, email);
    return { user, requiresVerification: true as const };
  }

  async login(email: string, password: string) {
    try {
      return await this._authenticateAndUpsert(email, password);
    } catch (err: unknown) {
      const name = (err as { name?: string }).name;
      if (name === 'NotAuthorizedException' || name === 'UserNotFoundException') {
        throw new AppError(401, 'Invalid email or password');
      }
      if (name === 'UserNotConfirmedException') {
        throw new AppError(403, 'Please verify your email address to log in.', ERROR_CODES.EMAIL_NOT_VERIFIED);
      }
      throw err;
    }
  }

  /**
   * Confirms the account with the 6-digit code Cognito emailed at sign-up (or on resend). Cognito
   * then marks the user CONFIRMED and email_verified=true. An already-confirmed account counts as
   * success, so a double-tap or retry still lets the app go on to log in.
   */
  async confirmSignup(email: string, code: string): Promise<void> {
    try {
      await getCognito().send(
        new ConfirmSignUpCommand({ ClientId: env.cognitoClientId(), Username: email, ConfirmationCode: code }),
      );
    } catch (err: unknown) {
      const name = (err as { name?: string }).name;
      switch (name) {
        case 'NotAuthorizedException':
          // "User cannot be confirmed. Current status is CONFIRMED" — nothing left to do.
          logger.warn('Confirm sign-up: already confirmed', { message: (err as Error).message });
          return;
        case 'CodeMismatchException':
        case 'UserNotFoundException':
          throw new AppError(400, 'That code is incorrect. Please check it and try again.');
        case 'ExpiredCodeException':
          throw new AppError(400, 'That code has expired. Please request a new one.');
        case 'LimitExceededException':
        case 'TooManyFailedAttemptsException':
        case 'TooManyRequestsException':
          throw new AppError(429, 'Too many attempts. Please try again later.');
        default:
          throw err;
      }
    }
  }

  /**
   * Emails a fresh confirmation code. Same response whether or not the account exists or is
   * already confirmed, so it can't be used to find out which emails have accounts.
   */
  async resendVerification(email: string): Promise<void> {
    try {
      await getCognito().send(
        new ResendConfirmationCodeCommand({ ClientId: env.cognitoClientId(), Username: email }),
      );
    } catch (err: unknown) {
      const name = (err as { name?: string }).name;
      if (name === 'LimitExceededException' || name === 'TooManyRequestsException') {
        throw new AppError(429, 'Too many code requests. Please try again later.');
      }
      if (name === 'InvalidParameterException' || name === 'UserNotFoundException') {
        // Already confirmed, or no such user — no code to send; same generic response.
        logger.warn('Resend verification: no code sent', { name, message: (err as Error).message });
        return;
      }
      throw err;
    }
  }

  /**
   * Starts Cognito's forgot-password flow — Cognito emails a 6-digit code (HTML from the
   * CustomMessage trigger, sent via SES). Deliberately silent about whether the account exists:
   * the client has preventUserExistenceErrors on, and an unverified email is logged, not surfaced.
   */
  async forgotPassword(email: string): Promise<void> {
    try {
      await getCognito().send(
        new ForgotPasswordCommand({ ClientId: env.cognitoClientId(), Username: email }),
      );
    } catch (err: unknown) {
      const name = (err as { name?: string }).name;
      if (name === 'LimitExceededException' || name === 'TooManyRequestsException') {
        throw new AppError(429, 'Too many reset requests. Please try again later.');
      }
      if (name === 'InvalidParameterException' || name === 'UserNotFoundException') {
        // Unverified email (account predates email_verified backfill) or unknown user — no email
        // can be sent, but the caller gets the same generic response either way.
        logger.warn('Forgot password: no code sent', { name, message: (err as Error).message });
        return;
      }
      throw err;
    }
  }

  /** Completes the reset with the emailed code, then signs the account out everywhere so any
   * session an attacker may hold (the usual reason for a reset) stops refreshing. */
  async resetPassword(email: string, code: string, newPassword: string): Promise<void> {
    try {
      await getCognito().send(
        new ConfirmForgotPasswordCommand({
          ClientId:         env.cognitoClientId(),
          Username:         email,
          ConfirmationCode: code,
          Password:         newPassword,
        }),
      );
    } catch (err: unknown) {
      const name = (err as { name?: string }).name;
      switch (name) {
        case 'CodeMismatchException':
        case 'UserNotFoundException':
          throw new AppError(400, 'That code is incorrect. Please check it and try again.');
        case 'ExpiredCodeException':
          throw new AppError(400, 'That code has expired. Please request a new one.');
        case 'InvalidPasswordException':
          throw new AppError(400, PASSWORD_RULE_MESSAGE);
        case 'LimitExceededException':
        case 'TooManyFailedAttemptsException':
        case 'TooManyRequestsException':
          throw new AppError(429, 'Too many attempts. Please try again later.');
        default:
          throw err;
      }
    }
    await this.signOutEverywhere(email);
  }

  /**
   * POST /auth/logout — revokes the refresh token (and the tokens issued from it) so a copied token
   * can't keep the session alive. Idempotent: an unknown/already-revoked token is still a success.
   */
  async logout(refreshToken: string): Promise<void> {
    try {
      await getCognito().send(new RevokeTokenCommand({ ClientId: env.cognitoClientId(), Token: refreshToken }));
    } catch (err: unknown) {
      const name = (err as { name?: string }).name;
      if (name === 'TooManyRequestsException') throw new AppError(429, 'Too many requests. Please try again later.');
      // Invalid / expired / already revoked → nothing left to revoke.
      logger.warn('Logout: token not revoked', { name });
    }
  }

  /** Invalidates every refresh token for the user (password reset). Best effort — never fails the caller. */
  async signOutEverywhere(username: string): Promise<void> {
    try {
      await getCognito().send(new AdminUserGlobalSignOutCommand({ UserPoolId: env.cognitoUserPoolId(), Username: username }));
    } catch (err: unknown) {
      logger.warn('Global sign-out failed', { name: (err as { name?: string }).name });
    }
  }

  async me(sub: string) {
    const user = await this.userRepo.getBySub(sub);
    if (!user) throw new AppError(401, 'User not found');
    return user;
  }

  /**
   * Exchanges a still-valid refresh token for a new id token, without the user re-entering their
   * password. Cognito doesn't rotate the refresh token on this flow — the same one keeps working
   * until it hits its own validity (365 days, see COGNITO_TOKEN_VALIDITY) or is revoked by
   * logout()/signOutEverywhere(); the client calls this each time the short-lived id token (1h) expires.
   */
  async refresh(refreshToken: string) {
    let result;
    try {
      result = await getCognito().send(
        new AdminInitiateAuthCommand({
          UserPoolId: env.cognitoUserPoolId(),
          ClientId:   env.cognitoClientId(),
          AuthFlow:   'REFRESH_TOKEN_AUTH',
          AuthParameters: { REFRESH_TOKEN: refreshToken },
        }),
      );
    } catch (err: unknown) {
      const name = (err as { name?: string }).name;
      if (name === 'NotAuthorizedException') {
        throw new AppError(401, 'Refresh token is invalid or expired');
      }
      throw err;
    }

    const idToken = result.AuthenticationResult?.IdToken;
    if (!idToken) throw new AppError(500, 'Cognito did not return a token');

    await getVerifier().verify(idToken);

    return { token: idToken };
  }

  /** Removes the Cognito login. Username is the email we registered with (see register()).
   * Already-gone users are treated as success so a retried account deletion can finish. */
  async deleteCognitoUser(username: string) {
    try {
      await getCognito().send(
        new AdminDeleteUserCommand({
          UserPoolId: env.cognitoUserPoolId(),
          Username:   username,
        }),
      );
    } catch (err: unknown) {
      if ((err as { name?: string }).name === 'UserNotFoundException') return;
      throw err;
    }
  }

  /** True when the account exists and is still waiting for its email confirmation code. */
  private async _isUnconfirmed(email: string): Promise<boolean> {
    try {
      const res = await getCognito().send(
        new AdminGetUserCommand({ UserPoolId: env.cognitoUserPoolId(), Username: email }),
      );
      return res.UserStatus === UserStatusType.UNCONFIRMED;
    } catch (err: unknown) {
      logger.warn('AdminGetUser failed while checking sign-up status', { name: (err as { name?: string }).name });
      return false;
    }
  }

  private async _authenticateAndUpsert(email: string, password: string) {
    const result = await getCognito().send(
      new AdminInitiateAuthCommand({
        UserPoolId: env.cognitoUserPoolId(),
        ClientId:   env.cognitoClientId(),
        AuthFlow:   'ADMIN_USER_PASSWORD_AUTH',
        AuthParameters: { USERNAME: email, PASSWORD: password },
      }),
    );

    const idToken      = result.AuthenticationResult?.IdToken;
    const refreshToken = result.AuthenticationResult?.RefreshToken;
    if (!idToken || !refreshToken) throw new AppError(500, 'Cognito did not return a token');

    const payload = await getVerifier().verify(idToken);
    const user    = await this.userRepo.upsertBySub(payload.sub, email);

    return { token: idToken, refreshToken, user };
  }
}
