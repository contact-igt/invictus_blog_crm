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
  it('keeps the public client identifier in newsletter action links (article links no longer carry it)', () => {
    const config: NewsletterTenantConfig = { clientId: '1', clientPublicId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', clientName: 'Acme', senderName: 'Acme', fromEmail: 'sender@example.invalid', replyTo: null, websiteUrl: 'https://acme.example', brand: { name: 'Acme', websiteUrl: 'https://acme.example', logoUrl: null } };
    expect(tenantBlogUrl(config, 'hello')).toBe('https://acme.example/blog/hello');
    expect(tenantLink(config, '/newsletter/unsubscribe', 'a+b')).toBe('https://acme.example/newsletter/unsubscribe?client_public_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&token=a%2Bb');
  });
  it('uses safe client colours in the email shell', () => {
    const html = renderBrandedEmailShell({ brand: { name: 'Acme', websiteUrl: 'https://acme.example', logoUrl: null, primaryColour: '#123456', secondaryColour: '#abcdef' }, documentTitle: 'Test', previewText: '', contentHtml: '' });
    expect(html).toContain('background-color: #123456');
    expect(html).toContain('background-color: #abcdef');
  });
});

describe('tenantBlogUrl (campaign article links)', () => {
  const tenant = (clientPublicId: string, websiteUrl: string): NewsletterTenantConfig => ({ clientId: '1', clientPublicId, clientName: 'T', senderName: 'T', fromEmail: 'sender@example.invalid', replyTo: null, websiteUrl, brand: { name: 'T', websiteUrl, logoUrl: null } });
  const A = tenant('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'https://www.riohospital.example');
  const B = tenant('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'https://clinic-b.example/site');

  it('is {website_url}/blog/{slug} for each tenant independently, with no client id in the path', () => {
    expect(tenantBlogUrl(A, 'dry-eye-care')).toBe('https://www.riohospital.example/blog/dry-eye-care');
    expect(tenantBlogUrl(B, 'dry-eye-care')).toBe('https://clinic-b.example/site/blog/dry-eye-care');
    for (const url of [tenantBlogUrl(A, 'x-1'), tenantBlogUrl(B, 'x-1')]) {
      expect(url).not.toContain('aaaaaaaa');
      expect(url).not.toContain('bbbbbbbb');
    }
  });

  it('normalises website_url (trailing slash, query, fragment) and never falls back to another site', () => {
    expect(tenantBlogUrl(tenant(A.clientPublicId, 'https://www.riohospital.example/'), 'a')).toBe('https://www.riohospital.example/blog/a');
    expect(tenantBlogUrl(tenant(A.clientPublicId, 'https://www.riohospital.example/?utm=1#top'), 'a')).toBe('https://www.riohospital.example/blog/a');
    expect(tenantBlogUrl(tenant(A.clientPublicId, 'https://www.riohospital.example/base/'), 'a')).toBe('https://www.riohospital.example/base/blog/a');
    expect(() => tenantBlogUrl(tenant(A.clientPublicId, 'javascript:alert(1)'), 'a')).toThrow(/website URL/);
    expect(() => tenantBlogUrl(tenant(A.clientPublicId, ''), 'a')).toThrow(/website URL/);
  });

  it('rejects slugs that are not plain kebab-case, so nothing can break out of the path', () => {
    for (const slug of ['', ' ', '../etc', 'a/b', 'a?x=1', 'a#b', 'a b', 'a%2Fb', '-a', 'a--b', 'Ünï']) expect(() => tenantBlogUrl(A, slug), slug).toThrow(/slug/);
    expect(tenantBlogUrl(A, ' trimmed-slug ')).toBe('https://www.riohospital.example/blog/trimmed-slug');
  });
});
