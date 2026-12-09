import { describe, expect, it } from 'vitest';
import { senderNameFromCompany, tenantBlogUrl, tenantLink, type NewsletterTenantConfig } from '../src/modules/newsletters/newsletter-tenant.service.js';
import { settingDefinitionByKey } from '../src/modules/settings/settings.definitions.js';
import { renderBrandedEmailShell } from '../src/modules/newsletters/email-theme.js';

describe('derived newsletter sender name', () => {
  it('uses the registered name and remains valid for long or unsafe company names', () => {
    const schema = settingDefinitionByKey.get('newsletter_sender_display_name')!.schema;
    for (const input of ['Acme Ltd', '<>"\r\n', 'A'.repeat(191), 'Long "Company" <name>']) {
      const value = senderNameFromCompany(input);
      expect(schema.safeParse(value).success).toBe(true);
      expect(value.length).toBeLessThanOrEqual(100);
    }
    expect(senderNameFromCompany('Acme Ltd')).toBe('Acme Ltd');
  });
  it('keeps the public client identifier in article and newsletter links', () => {
    const config: NewsletterTenantConfig = { clientId: '1', clientPublicId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', clientName: 'Acme', senderName: 'Acme', fromEmail: 'sender@example.invalid', replyTo: null, websiteUrl: 'https://acme.example', brand: { name: 'Acme', websiteUrl: 'https://acme.example', logoUrl: null } };
    expect(tenantBlogUrl(config, 'hello')).toBe('https://acme.example/blog/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/hello');
    expect(tenantLink(config, '/newsletter/unsubscribe', 'a+b')).toBe('https://acme.example/newsletter/unsubscribe?client_public_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&token=a%2Bb');
  });
  it('uses safe client colours in the email shell', () => {
    const html = renderBrandedEmailShell({ brand: { name: 'Acme', websiteUrl: 'https://acme.example', logoUrl: null, primaryColour: '#123456', secondaryColour: '#abcdef' }, documentTitle: 'Test', previewText: '', contentHtml: '' });
    expect(html).toContain('background-color: #123456');
    expect(html).toContain('background-color: #abcdef');
  });
});
