import { env } from '../../config/environment.js';
import {
  type EmailBrand,
  absoluteWebsiteUrl,
  emailBrand,
  escapeEmailHtml,
  escapeEmailMultilineText,
  renderBrandedEmailShell,
  emailBrandColours,
  renderEmailButton,
  renderEmailTestBanner,
  safeEmailHttpUrl
} from './email-theme.js';

export interface EmailTemplate {
  subject: string;
  htmlBody: string;
  textBody: string;
}

export function generateVerificationEmail(
  verificationUrl: string,
  _email: string,
  brand: EmailBrand
): EmailTemplate {
  const subject = `Confirm Your Subscription to ${brand.name}`;
  const expiryHours = env.NEWSLETTER_VERIFICATION_TOKEN_TTL_HOURS;
  const safeVerificationUrl = safeEmailHttpUrl(verificationUrl, brand.websiteUrl) as string;
  const previewText = `Confirm your ${brand.name} newsletter subscription. This link expires in ${expiryHours} hours.`;

  const colours = emailBrandColours(brand);
  const contentHtml = `
    <p style="color: ${colours.secondary}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; font-weight: 700; letter-spacing: 1.2px; line-height: 18px; margin: 0 0 12px; text-align: center; text-transform: uppercase;">
      ${escapeEmailHtml(brand.name)} Newsletter
    </p>
    <h1 class="email-title" style="color: ${emailBrand.heading}; font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 34px; font-weight: 700; letter-spacing: -0.5px; line-height: 41px; margin: 0 0 18px; text-align: center;">
      Confirm your subscription
    </h1>
    <p style="color: ${emailBrand.body}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 16px; line-height: 26px; margin: 0 0 28px; text-align: center;">
      Thank you for joining ${escapeEmailHtml(brand.name)}. Confirm your email address to receive our latest articles and updates.
    </p>
    ${renderEmailButton('Confirm Subscription', safeVerificationUrl, colours.primary)}
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${emailBrand.lightBlue}" style="background-color: ${emailBrand.lightBlue}; border: 1px solid ${emailBrand.border}; border-radius: 12px; margin: 30px 0 0;">
      <tr>
        <td style="padding: 18px 20px;">
          <p style="color: ${emailBrand.heading}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 14px; font-weight: 700; line-height: 21px; margin: 0 0 4px;">Link expires in ${expiryHours} hours</p>
          <p style="color: ${emailBrand.body}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 13px; line-height: 20px; margin: 0;">For your security, use the confirmation button before the link expires.</p>
        </td>
      </tr>
    </table>
    <p style="color: ${emailBrand.muted}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; line-height: 19px; margin: 24px 0 7px;">If the button does not work, copy and paste this link into your browser:</p>
    <p style="font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; line-height: 19px; margin: 0; overflow-wrap: anywhere; word-break: break-all;">
      <a href="${escapeEmailHtml(safeVerificationUrl)}" style="color: ${colours.primary}; text-decoration: underline;">${escapeEmailHtml(safeVerificationUrl)}</a>
    </p>
    <div style="border-top: 1px solid ${emailBrand.border}; margin: 30px 0 20px;"></div>
    <p style="color: ${emailBrand.muted}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; line-height: 19px; margin: 0 0 8px; text-align: center;">You will only receive emails when we publish new articles, and you can unsubscribe at any time.</p>
    <p style="color: ${emailBrand.muted}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; line-height: 19px; margin: 0; text-align: center;">If you did not request this subscription, you can safely ignore this email.</p>
  `.trim();

  const htmlBody = renderBrandedEmailShell({ brand, documentTitle: subject, previewText, contentHtml });
  const textBody = `
Confirm Your Subscription to ${brand.name}

Thank you for joining ${brand.name}.

Confirm your email address by visiting:
${safeVerificationUrl}

This link expires in ${expiryHours} hours.

You will only receive emails when we publish new articles, and you can unsubscribe at any time.

If you did not request this subscription, you can safely ignore this email.

${brand.name}
${brand.websiteUrl}
  `.trim();

  return { subject, htmlBody, textBody };
}

export function generateResubscriptionEmail(resubscriptionUrl: string, email: string, brand: EmailBrand): EmailTemplate {
  const base = generateVerificationEmail(resubscriptionUrl, email, brand);
  return {
    subject: `Confirm Your New Subscription Request to ${brand.name}`,
    htmlBody: base.htmlBody
      .replace(/Confirm your subscription/gi, 'Confirm your new subscription request')
      .replace(/Thank you for joining/gi, 'You previously unsubscribed. If you want to rejoin'),
    textBody: `You previously unsubscribed from ${brand.name}. You will remain unsubscribed unless you personally confirm this new request.\n\nConfirm your new subscription request:\n${resubscriptionUrl}\n\nIf you did not request this, ignore this email.`
  };
}

export interface CampaignEmailParams {
  brand: EmailBrand;
  campaignSubject: string;
  previewText?: string | null;
  blogTitle: string;
  blogExcerpt: string;
  blogSlug: string;
  blogUrl: string;
  featuredImageUrl?: string;
  unsubscribeUrl: string;
  isTest?: boolean;
}

export function generateCampaignEmail(params: CampaignEmailParams): EmailTemplate {
  const subject = `${params.isTest ? '[TEST] ' : ''}${params.campaignSubject}`;
  const safeBlogUrl = safeEmailHttpUrl(params.blogUrl, params.brand.websiteUrl) as string;
  const safeFeaturedImageUrl = safeEmailHttpUrl(params.featuredImageUrl);
  const safeUnsubscribeUrl = params.isTest
    ? undefined
    : safeEmailHttpUrl(params.unsubscribeUrl, absoluteWebsiteUrl(params.brand, '/newsletter/unsubscribe'));
  const previewText = params.previewText?.trim() || `New from ${params.brand.name}: ${params.blogTitle}`;

  const featuredImageHtml = safeFeaturedImageUrl
    ? `
      <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin: 0 0 28px;">
        <tr>
          <td><img class="featured-image" src="${escapeEmailHtml(safeFeaturedImageUrl)}" width="508" alt="${escapeEmailHtml(params.blogTitle)}" style="border-radius: 14px; height: auto; max-width: 508px; object-fit: cover; width: 100%;"></td>
        </tr>
      </table>
    `.trim()
    : '';

  const colours = emailBrandColours(params.brand);
  const subscriptionHtml = params.isTest
    ? '<strong>This is a test email. The unsubscribe action is intentionally disabled.</strong>'
    : `You can <a href="${escapeEmailHtml(safeUnsubscribeUrl as string)}" style="color: ${colours.primary}; font-weight: 700; text-decoration: underline;">unsubscribe here</a> at any time.`;

  const contentHtml = `
    ${params.isTest ? renderEmailTestBanner('Test email — not sent to subscribers') : ''}
    <p style="color: ${colours.secondary}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; font-weight: 700; letter-spacing: 1.2px; line-height: 18px; margin: 0 0 12px; text-align: center; text-transform: uppercase;">Latest Article</p>
    ${featuredImageHtml}
    <h1 class="email-title" style="color: ${emailBrand.heading}; font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 34px; font-weight: 700; letter-spacing: -0.5px; line-height: 42px; margin: 0 0 18px; text-align: center;">${escapeEmailHtml(params.blogTitle)}</h1>
    <p style="color: ${emailBrand.body}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 16px; line-height: 27px; margin: 0 0 28px; text-align: center;">${escapeEmailMultilineText(params.blogExcerpt)}</p>
    ${renderEmailButton('Read Full Article', safeBlogUrl, colours.primary)}
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${emailBrand.lightBlue}" style="background-color: ${emailBrand.lightBlue}; border: 1px solid ${emailBrand.border}; border-radius: 12px; margin: 30px 0 0;">
      <tr>
        <td style="padding: 18px 20px;">
                  </td>
      </tr>
    </table>
    <div style="border-top: 1px solid ${emailBrand.border}; margin: 30px 0 20px;"></div>
    <p style="color: ${emailBrand.muted}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; line-height: 19px; margin: 0; text-align: center;">This email was sent because you subscribed to the ${escapeEmailHtml(params.brand.name)} newsletter. ${subscriptionHtml}</p>
  `.trim();

  const htmlBody = renderBrandedEmailShell({ brand: params.brand, documentTitle: subject, previewText, contentHtml });
  const textBody = `
${params.isTest ? '[TEST EMAIL — NOT SENT TO SUBSCRIBERS]\n\n' : ''}${previewText}

${params.blogTitle}

${params.blogExcerpt}

Read the full article:
${safeBlogUrl}

${
  params.isTest
    ? 'This is a test email. The unsubscribe action is intentionally disabled.'
    : `You received this email because you subscribed to the ${params.brand.name} newsletter.\nUnsubscribe: ${safeUnsubscribeUrl}`
}

${params.brand.name}
${params.brand.websiteUrl}
  `.trim();

  return { subject, htmlBody, textBody };
}

export interface SmtpDiagnosticEmailParams {
  brand: EmailBrand;
  timestamp?: Date;
}

export function generateSmtpDiagnosticEmail(
  params: SmtpDiagnosticEmailParams
): EmailTemplate {
  const timestamp = (params.timestamp || new Date()).toISOString();
  const subject = `[TEST] ${params.brand.name} email delivery check`;
  const previewText = `Your ${params.brand.name} SMTP configuration delivered this diagnostic email successfully.`;

  const colours = emailBrandColours(params.brand);
  const contentHtml = `
    ${renderEmailTestBanner('SMTP diagnostic email')}
    <p style="color: ${colours.secondary}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; font-weight: 700; letter-spacing: 1.2px; line-height: 18px; margin: 0 0 12px; text-align: center; text-transform: uppercase;">Delivery Check</p>
    <h1 class="email-title" style="color: ${emailBrand.heading}; font-family: 'Bricolage Grotesque', 'Segoe UI', Arial, sans-serif; font-size: 32px; font-weight: 700; line-height: 39px; margin: 0 0 18px; text-align: center;">Email delivery is working</h1>
    <p style="color: ${emailBrand.body}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 16px; line-height: 26px; margin: 0 0 26px; text-align: center;">The backend connected to the configured mail provider and delivered this message successfully.</p>
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${emailBrand.lightBlue}" style="background-color: ${emailBrand.lightBlue}; border: 1px solid ${emailBrand.border}; border-radius: 12px;">
      <tr>
        <td style="padding: 18px 20px;">
          <p style="color: ${emailBrand.muted}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; font-weight: 700; letter-spacing: 0.8px; line-height: 17px; margin: 0 0 4px; text-transform: uppercase;">Generated at</p>
          <p style="color: ${emailBrand.heading}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 14px; font-weight: 700; line-height: 21px; margin: 0;">${escapeEmailHtml(timestamp)}</p>
        </td>
      </tr>
    </table>
    <p style="color: ${emailBrand.muted}; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; line-height: 19px; margin: 24px 0 0; text-align: center;">No subscriber confirmation or unsubscribe action is attached to this diagnostic message.</p>
  `.trim();

  const htmlBody = renderBrandedEmailShell({ brand: params.brand, documentTitle: subject, previewText, contentHtml });
  const textBody = `
${params.brand.name} email delivery check

Email delivery is working.

The backend connected to the configured mail provider and delivered this message successfully.

Generated at: ${timestamp}

No subscriber confirmation or unsubscribe action is attached to this diagnostic message.

${params.brand.name}
${params.brand.websiteUrl}
  `.trim();

  return { subject, htmlBody, textBody };
}
