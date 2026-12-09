import { describe, expect, it } from 'vitest';
import { NEUTRAL_BRANDING, brandingCssVars, contrastRatio, normalizeBranding, readableTextOn } from './branding';

describe('branding model', () => {
  it('falls back to neutral defaults when settings are missing or invalid', () => {
    expect(normalizeBranding(null)).toEqual(NEUTRAL_BRANDING);
    const b = normalizeBranding({ primary_theme_colour: 'red; background:url(x)', secondary_theme_colour: '#12', logo_url: 'javascript:alert(1)', favicon_url: 'data:text/html,x', website_url: 'ftp://x', appearance: 'neon' });
    expect(b).toEqual(NEUTRAL_BRANDING);
  });

  it('keeps valid client values and emits only computed hex CSS variables', () => {
    const b = normalizeBranding({ client_display_name: ' Acme ', primary_theme_colour: '#FFCC00', secondary_theme_colour: '#003366', appearance: 'dark', logo_url: 'https://cdn.example.com/l.png', website_url: 'https://acme.test' });
    expect(b).toMatchObject({ name: 'Acme', primary: '#ffcc00', appearance: 'dark', logoUrl: 'https://cdn.example.com/l.png' });
    const vars = brandingCssVars(b);
    for (const value of Object.values(vars)) expect(value).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('chooses readable text for light and dark brand colours', () => {
    expect(readableTextOn('#ffee00')).toBe('#0f172a');
    expect(readableTextOn('#1f2937')).toBe('#ffffff');
    expect(contrastRatio(readableTextOn('#336699'), '#336699')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(readableTextOn('#ffee00'), '#ffee00')).toBeGreaterThanOrEqual(4.5);
  });
});
