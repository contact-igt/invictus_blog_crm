/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useMemo, useState } from 'react';
import { NEUTRAL_BRANDING, brandingCssVars, normalizeBranding, type Branding } from '@/lib/branding';
import { getPublicClientSettings } from '@/services/public-blog.service';
import { useDocumentBranding } from './branding-provider';

/**
 * Brands a public page from the approved public settings API of ONE explicit client public id. The result is stored with the
 * id it was fetched for, so a slow response for a previous client can never style another client's page. Failures keep the
 * neutral Invictus look.
 */
export function PublicBrandFrame({ clientPublicId, children }: Readonly<{ clientPublicId: string; children: React.ReactNode }>) {
  const [loaded, setLoaded] = useState<{ id: string; branding: Branding; title: string | null; description: string | null } | null>(null);

  useEffect(() => {
    let current = true;
    getPublicClientSettings(clientPublicId)
      .then((settings) => { if (current) setLoaded({ id: clientPublicId, branding: normalizeBranding(settings as unknown as Record<string, unknown>), title: settings.blog_display_title ?? settings.client_display_name ?? null, description: settings.blog_description ?? null }); })
      .catch(() => undefined);
    return () => { current = false; };
  }, [clientPublicId]);

  const match = loaded?.id === clientPublicId ? loaded : null;
  const branding = match?.branding ?? NEUTRAL_BRANDING;
  const style = useMemo(() => brandingCssVars(branding) as React.CSSProperties, [branding]);
  useDocumentBranding(match?.title ?? 'Blog', branding.faviconUrl, 'light');

  return (
    <div style={style} data-public-client={clientPublicId}>
      {match && (branding.logoUrl || match.title) && (
        <header className="mb-6 flex items-center gap-3">
          {branding.logoUrl && <img src={branding.logoUrl} alt={`${match.title ?? 'Client'} logo`} className="h-10 w-10 rounded-lg object-contain" />}
          {match.title && (branding.websiteUrl
            ? <a href={branding.websiteUrl} rel="noopener noreferrer" className="text-sm font-semibold uppercase tracking-wide text-gray-600 hover:underline">{match.title}</a>
            : <p className="text-sm font-semibold uppercase tracking-wide text-gray-500">{match.title}</p>)}
        </header>
      )}
      {children}
    </div>
  );
}
