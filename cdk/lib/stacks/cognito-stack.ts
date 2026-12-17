import * as cdk from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambdaNode from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as path from 'path';
import { Construct } from 'constructs';
import type { AppConfig } from '../config/app-config';
import { LAMBDA_RUNTIME, LAMBDA_ARCHITECTURE, ESM_BUNDLE_BANNER, getBundlingOptions, logRetentionDays } from '../config/lambda-config';
import {
  COGNITO_PASSWORD_POLICY,
  COGNITO_AUTH_FLOWS,
  COGNITO_TOKEN_VALIDITY,
  COGNITO_SIGN_IN_ALIASES,
  COGNITO_AUTO_VERIFY,
  COGNITO_STANDARD_ATTRIBUTES,
  COGNITO_ADMIN_IAM_ACTIONS,
} from '../config/cognito-config';

export interface CognitoStackProps extends cdk.StackProps {
  config: AppConfig;
}

/** Outputs passed to LambdaStack so Cognito IDs never need to be hardcoded. */
export interface CognitoOutputs {
  userPoolId:       string;
  userPoolClientId: string;
  userPoolArn:      string;
}

export class CognitoStack extends cdk.Stack {
  readonly userPool: cognito.UserPool;
  readonly userPoolClient: cognito.UserPoolClient;
  /** Key the backend sends on SignUp; the PreSignUp trigger rejects SignUps without it. */
  readonly signupKeySecret: secretsmanager.Secret;
  readonly outputs: CognitoOutputs;

  constructor(scope: Construct, id: string, props: CognitoStackProps) {
    super(scope, id, props);

    const { config } = props;
    const isProd = config.env === 'prod';

    // ── CustomMessage trigger (HTML email templates) ──────────────────────────
    // Lives in this stack, not LambdaStack: LambdaStack already depends on Cognito, so wiring one
    // of its functions as a pool trigger would create a cycle. Imports no third-party packages,
    // so it's bundled standalone without the shared layer.

    const repoRoot = path.join(__dirname, '../../..');
    const customMessageName = config.prefix('cognito-custom-message');
    const customMessageFn = new lambdaNode.NodejsFunction(this, 'CustomMessageTrigger', {
      functionName:     customMessageName,
      description:      'Cognito CustomMessage trigger — renders HTML email templates',
      entry:            path.join(repoRoot, 'app', 'lambdas', 'cognito-triggers', 'custom-message.ts'),
      handler:          'handler',
      runtime:          LAMBDA_RUNTIME,
      architecture:     LAMBDA_ARCHITECTURE,
      memorySize:       256,
      timeout:          cdk.Duration.seconds(5),
      logGroup:         new logs.LogGroup(this, 'CustomMessageTriggerLogs', {
        logGroupName:  `/aws/lambda/${customMessageName}`,
        retention:     logRetentionDays(config.env),
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
      projectRoot:      repoRoot,
      depsLockFilePath: path.join(repoRoot, 'package-lock.json'),
      bundling: {
        ...getBundlingOptions(config.env),
        tsconfig: path.join(repoRoot, 'app', 'tsconfig.json'),
      },
    });

    // ── PreSignUp trigger (only our backend may call SignUp) ──────────────────
    // Self sign-up is on so new users stay UNCONFIRMED until they enter Cognito's emailed code,
    // which also opens the public SignUp API to anyone with the client id. The backend sends this
    // CDK-generated key as ClientMetadata.signupKey and the trigger rejects SignUps without it, so
    // every account still goes through /onboard-parents (pilot-area check, parent record).

    this.signupKeySecret = new secretsmanager.Secret(this, 'SignupKeySecret', {
      secretName:  `${config.appName}/${config.env}/signup-key`,
      description: `${config.appName} ${config.env} — key the backend passes to Cognito SignUp (checked by the PreSignUp trigger)`,
      generateSecretString: { passwordLength: 48, excludePunctuation: true },
    });

    const preSignUpName = config.prefix('cognito-pre-signup');
    const preSignUpFn = new lambdaNode.NodejsFunction(this, 'PreSignUpTrigger', {
      functionName:     preSignUpName,
      description:      'Cognito PreSignUp trigger — only allows SignUp calls that carry the backend signup key',
      entry:            path.join(repoRoot, 'app', 'lambdas', 'cognito-triggers', 'pre-signup.ts'),
      handler:          'handler',
      runtime:          LAMBDA_RUNTIME,
      architecture:     LAMBDA_ARCHITECTURE,
      memorySize:       256,
      timeout:          cdk.Duration.seconds(5),
      environment:      { SIGNUP_KEY_SECRET_ID: this.signupKeySecret.secretArn },
      logGroup:         new logs.LogGroup(this, 'PreSignUpTriggerLogs', {
        logGroupName:  `/aws/lambda/${preSignUpName}`,
        retention:     logRetentionDays(config.env),
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
      projectRoot:      repoRoot,
      depsLockFilePath: path.join(repoRoot, 'package-lock.json'),
      bundling: {
        // Not on the shared layer: Secrets Manager client (+ its @smithy deps) is bundled in, and
        // needs the banner's `require` shim to load in ESM.
        ...getBundlingOptions(config.env),
        tsconfig: path.join(repoRoot, 'app', 'tsconfig.json'),
        banner:   ESM_BUNDLE_BANNER,
      },
    });
    this.signupKeySecret.grantRead(preSignUpFn);

    // ── User Pool ─────────────────────────────────────────────────────────────

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName:         config.cognitoNames.userPool,
      // On so SignUp/ConfirmSignUp/ResendConfirmationCode work (users stay UNCONFIRMED until they
      // enter the emailed code). Direct public SignUp calls are blocked by the PreSignUp trigger.
      selfSignUpEnabled:    true,
      userVerification: {
        // The email itself comes from the CustomMessage trigger (verify-email template); this is
        // Cognito's fallback text.
        emailStyle:   cognito.VerificationEmailStyle.CODE,
        emailSubject: 'Your native: Local Favourites verification code',
        emailBody:    'Your native: Local Favourites verification code is {####}',
      },
      signInAliases:        COGNITO_SIGN_IN_ALIASES,
      autoVerify:           COGNITO_AUTO_VERIFY,
      standardAttributes:   COGNITO_STANDARD_ATTRIBUTES,
      passwordPolicy:       COGNITO_PASSWORD_POLICY,
      accountRecovery:      cognito.AccountRecovery.EMAIL_ONLY,
      // Send Cognito emails (password reset codes) through SES from our verified sender instead of
      // Cognito's default no-reply address. While SES is in sandbox mode, mail only reaches
      // SES-verified recipients — request production access before going live.
      email: cognito.UserPoolEmail.withSES({
        fromEmail: config.fromEmail,
        fromName:  'native: Local Favourites',
        sesRegion: config.awsRegion ?? cdk.Stack.of(this).region,
      }),
      lambdaTriggers: {
        customMessage: customMessageFn,
        preSignUp:     preSignUpFn,
      },
      removalPolicy:        isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    // ── User Pool Client ──────────────────────────────────────────────────────

    this.userPoolClient = new cognito.UserPoolClient(this, 'UserPoolClient', {
      userPool:             this.userPool,
      userPoolClientName:   config.cognitoNames.userPoolClient,
      generateSecret:       false,
      authFlows:            COGNITO_AUTH_FLOWS,
      accessTokenValidity:  COGNITO_TOKEN_VALIDITY.accessToken,
      idTokenValidity:      COGNITO_TOKEN_VALIDITY.idToken,
      refreshTokenValidity: COGNITO_TOKEN_VALIDITY.refreshToken,
      // Unknown emails get the same responses as real ones (no account enumeration via
      // forgot-password or login).
      preventUserExistenceErrors: true,
    });

    // ── Outputs ───────────────────────────────────────────────────────────────

    this.outputs = {
      userPoolId:       this.userPool.userPoolId,
      userPoolClientId: this.userPoolClient.userPoolClientId,
      userPoolArn:      this.userPool.userPoolArn,
    };

    new cdk.CfnOutput(this, 'UserPoolId', {
      value:       this.userPool.userPoolId,
      description: `${config.appName} ${config.env} Cognito User Pool ID`,
      exportName:  config.prefix('user-pool-id'),
    });

    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value:       this.userPoolClient.userPoolClientId,
      description: `${config.appName} ${config.env} Cognito User Pool Client ID`,
      exportName:  config.prefix('user-pool-client-id'),
    });

    new cdk.CfnOutput(this, 'UserPoolArn', {
      value:      this.userPool.userPoolArn,
      exportName: config.prefix('user-pool-arn'),
    });
  }

  /**
   * Grant a Lambda the Cognito admin actions defined in COGNITO_ADMIN_IAM_ACTIONS.
   * Called by LambdaStack after functions are registered.
   */
  grantAdminActions(fn: lambdaNode.NodejsFunction, actions?: string[]): void {
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions:   actions ? actions.map((a) => `cognito-idp:${a}`) : COGNITO_ADMIN_IAM_ACTIONS,
        resources: [this.userPool.userPoolArn],
      }),
    );
  }
}
