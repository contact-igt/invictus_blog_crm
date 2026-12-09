/**
 * Client branding model. Every value is validated before it can reach a CSS variable, an <img> or a link: colours must be
 * 6-digit hex, URLs must be http(s). Anything missing or invalid falls back to neutral Invictus defaults. Never contains a
 * client identity; names and logos only ever come from the verified workspace (or one explicit public client id).
 */
export interface Branding {
  name: string | null;
  logoUrl: string | null;
  faviconUrl: string | null;
  primary: string;
  secondary: string;
  appearance: 'light' | 'dark' | 'system';
  websiteUrl: string | null;
}

export const NEUTRAL_BRANDING: Branding = {
  name: null,
  logoUrl: null,
  faviconUrl: null,
  primary: '#1f2937',
  secondary: '#6b7280',
  appearance: 'light',
  websiteUrl: null
};

const HEX = /^#[0-9a-f]{6}$/i;

export const isHexColour = (value: unknown): value is string => typeof value === 'string' && HEX.test(value);

export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

const channels = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Readable text colour (white or near-black) for a brand background. */
export function readableTextOn(background: string): string {
  return contrastRatio(background, '#ffffff') >= contrastRatio(background, '#0f172a') ? '#ffffff' : '#0f172a';
}

function mix(hex: string, target: [number, number, number], amount: number): string {
  const mixed = channels(hex).map((v, i) => Math.round(v + (target[i]! - v) * amount));
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Normalises a raw public-settings or settings projection into a Branding; invalid fields become neutral defaults. */
export function normalizeBranding(raw: Partial<Record<string, unknown>> | null | undefined): Branding {
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 150) : null);
  const appearance = raw?.appearance === 'dark' || raw?.appearance === 'system' ? raw.appearance : 'light';
  return {
    name: text(raw?.client_display_name),
    logoUrl: safeHttpUrl(raw?.logo_url),
    faviconUrl: safeHttpUrl(raw?.favicon_url),
    primary: isHexColour(raw?.primary_theme_colour) ? raw.primary_theme_colour.toLowerCase() : NEUTRAL_BRANDING.primary,
    secondary: isHexColour(raw?.secondary_theme_colour) ? raw.secondary_theme_colour.toLowerCase() : NEUTRAL_BRANDING.secondary,
    appearance,
    websiteUrl: safeHttpUrl(raw?.website_url)
  };
}

/** Validated CSS custom properties for a brand. Only computed hex values are emitted, never raw input. */
export function brandingCssVars(branding: Branding): Record<string, string> {
  const primary = isHexColour(branding.primary) ? branding.primary : NEUTRAL_BRANDING.primary;
  const secondary = isHexColour(branding.secondary) ? branding.secondary : NEUTRAL_BRANDING.secondary;
  return {
    '--brand-primary': primary,
    '--brand-primary-hover': mix(primary, [0, 0, 0], 0.15),
    '--brand-primary-light': mix(primary, [255, 255, 255], 0.9),
    '--brand-primary-contrast': readableTextOn(primary),
    '--brand-secondary': secondary,
    '--brand-secondary-contrast': readableTextOn(secondary)
  };
}
