import { describe, expect, it } from 'vitest';
import {
  generateCampaignEmail,
  generateSmtpDiagnosticEmail,
  generateVerificationEmail
} from '../src/modules/newsletters/email-templates.js';

const brand = { name: 'Acme Clinic', websiteUrl: 'https://acme.example', logoUrl: 'https://acme.example/logo.png' };
const bareBrand = { name: 'Beta Labs', websiteUrl: 'https://beta.example', logoUrl: null };

describe('tenant-branded email templates', () => {
  it('renders the verification email with the tenant branding and the confirmation URL', () => {
    const verificationUrl = 'https://acme.example/newsletter/verify?token=abc123&source=email';
    const template = generateVerificationEmail(verificationUrl, 'reader@example.com', brand);

    expect(template.subject).toBe('Confirm Your Subscription to Acme Clinic');
    expect(template.htmlBody).toContain('#293B77');
    expect(template.htmlBody).toContain('#D39A52');
    expect(template.htmlBody).toContain('https://acme.example/logo.png');
    expect(template.htmlBody).toContain('Acme Clinic');
    expect(template.htmlBody).not.toMatch(/Pixel Eye|pixeleye/i);
    expect(template.htmlBody).toContain('Confirm Subscription');
    expect(template.htmlBody).toContain('token=abc123&amp;source=email');
    expect(template.textBody).toContain(verificationUrl);
    expect(template.textBody).toContain('This link expires in');
  });

  it('renders a production campaign with preview text, image, article link and unsubscribe link', () => {
    const template = generateCampaignEmail({
      brand,
      campaignSubject: 'Protect your vision',
      previewText: 'A practical guide from Acme',
      blogTitle: 'Five ways to protect your eyes',
      blogExcerpt: 'Simple habits that support long-term eye health.',
      blogSlug: 'protect-your-eyes',
      blogUrl: 'https://acme.example/blog/protect-your-eyes',
      featuredImageUrl: 'https://media.example.com/eye-care.webp',
      unsubscribeUrl: 'https://acme.example/newsletter/unsubscribe?token=unsubscribe-token'
    });

    expect(template.subject).toBe('Protect your vision');
    expect(template.htmlBody).toContain('A practical guide from Acme');
    expect(template.htmlBody).toContain('https://media.example.com/eye-care.webp');
    expect(template.htmlBody).toContain('Read Full Article');
    expect(template.htmlBody).toContain('https://acme.example/blog/protect-your-eyes');
    expect(template.htmlBody).toContain('unsubscribe-token');
    expect(template.textBody).toContain('Unsubscribe:');
  });

  it('escapes campaign content and omits unsafe image URLs', () => {
    const template = generateCampaignEmail({
      brand,
      campaignSubject: 'Campaign',
      blogTitle: '<script>alert("title")</script>',
      blogExcerpt: '<img src=x onerror=alert(1)>',
      blogSlug: 'safe-slug',
      blogUrl: 'https://acme.example/blog/safe-slug',
      featuredImageUrl: 'javascript:alert(1)',
      unsubscribeUrl: 'https://acme.example/newsletter/unsubscribe?token=safe'
    });

    expect(template.htmlBody).not.toContain('<script>');
    expect(template.htmlBody).not.toContain('<img src=x');
    expect(template.htmlBody).not.toContain('javascript:alert(1)');
    expect(template.htmlBody).toContain('&lt;script&gt;');
    expect(template.htmlBody).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('renders a campaign test variant without a functional unsubscribe link', () => {
    const template = generateCampaignEmail({
      brand,
      campaignSubject: 'Campaign',
      blogTitle: 'Eye health',
      blogExcerpt: 'A useful article.',
      blogSlug: 'eye-health',
      blogUrl: 'https://acme.example/blog/eye-health',
      unsubscribeUrl: '#',
      isTest: true
    });

    expect(template.subject).toBe('[TEST] Campaign');
    expect(template.htmlBody).toContain('Test email');
    expect(template.htmlBody).toContain('unsubscribe action is intentionally disabled');
    expect(template.htmlBody).not.toContain('href="#"');
    expect(template.textBody).not.toContain('Unsubscribe: #');
  });

  it('renders a standalone branded SMTP diagnostic email', () => {
    const timestamp = new Date('2026-07-30T12:00:00.000Z');
    const template = generateSmtpDiagnosticEmail({ brand: bareBrand, timestamp });

    expect(template.subject).toBe('[TEST] Beta Labs email delivery check');
    expect(template.htmlBody).toContain('Email delivery is working');
    expect(template.htmlBody).toContain(timestamp.toISOString());
    expect(template.htmlBody).toContain('Beta Labs');
    expect(template.htmlBody).not.toMatch(/Pixel Eye|pixeleye|<img/i);
    expect(template.htmlBody).not.toContain('TEST_TOKEN');
    expect(template.textBody).toContain('No subscriber confirmation or unsubscribe action');
  });
});
