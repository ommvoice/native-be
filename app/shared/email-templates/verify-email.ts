import { BRAND, renderEmailLayout } from './layout';

/** Cognito's sign-up confirmation codes are valid for 24 hours — fixed by Cognito, not configurable. */
const CODE_VALIDITY_TEXT = '24 hours';

/**
 * Email-verification email (sign-up and resend). `code` is whatever Cognito hands the
 * CustomMessage trigger as `codeParameter` (the literal placeholder "{####}") — Cognito swaps in the
 * real code after the trigger returns, and rejects the message if the placeholder is missing.
 */
export function renderVerifyEmail(code: string): { subject: string; html: string } {
  const body = `
    <p style="margin:0 0 16px;font-size:18px;font-weight:bold;">Verify your email</p>
    <p style="margin:0 0 24px;">Welcome to ${BRAND.name}! Enter this code in the app to confirm your email address:</p>
    <p style="margin:0 0 24px;text-align:center;">
      <span style="display:inline-block;padding:14px 24px;background:${BRAND.surface};border:1px solid ${BRAND.green};border-radius:8px;font-family:'Courier New',Courier,monospace;font-size:30px;font-weight:bold;letter-spacing:8px;color:${BRAND.greenDark};">${code}</span>
    </p>
    <p style="margin:0 0 16px;color:${BRAND.muted};">This code expires in ${CODE_VALIDITY_TEXT}.</p>
    <p style="margin:0;color:${BRAND.muted};">Didn't sign up for ${BRAND.name}? You can safely ignore this email.</p>`;

  return {
    subject: `Your ${BRAND.name} verification code`,
    html:    renderEmailLayout({ preheader: 'Your email verification code is inside.', body }),
  };
}
