'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import config from '@/lib/config';
import { NEUTRAL_BRANDING, brandingCssVars, normalizeBranding, type Branding } from '@/lib/branding';
import { getMediaAsset } from '@/services/media.service';
import { getClientSettings, type ClientSettings } from '@/services/settings.service';

interface BrandingContextValue { branding: Branding; displayName: string; loading: boolean; reload: () => Promise<void> }

const NEUTRAL_VALUE: BrandingContextValue = { branding: NEUTRAL_BRANDING, displayName: config.appName, loading: false, reload: async () => undefined };
const BrandingContext = createContext<BrandingContextValue>(NEUTRAL_VALUE);

/** Branding of the active workspace, or neutral Invictus defaults outside a tenant shell. */
export const useBranding = () => useContext(BrandingContext);

async function resolveMediaUrl(id: string | null, signal: AbortSignal): Promise<string | null> {
  if (!id) return null;
  try {
    const asset = await getMediaAsset(id, { signal });
    return asset.status === 'active' ? asset.original_url : null;
  } catch {
    return null;
  }
}

/** Builds the branding projection from authenticated settings (media ids resolved to URLs through the tenant media API). */
export async function loadWorkspaceBranding(signal: AbortSignal): Promise<Branding> {
  const { settings } = await getClientSettings({ signal });
  return brandingFromSettings(settings, signal);
}

export async function brandingFromSettings(settings: ClientSettings, signal: AbortSignal): Promise<Branding> {
  const logo = await resolveMediaUrl(settings.logo_media_id, signal);
  return normalizeBranding({ ...settings, logo_url: logo, favicon_url: logo });
}

export function BrandingProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const { workspaceContext } = useAuth();
  const workspaceId = workspaceContext?.client.public_id ?? null;
  const workspaceName = workspaceContext?.client.name ?? null;
  // Result is stored WITH the workspace it belongs to; a result for any other workspace is never exposed.
  const [loaded, setLoaded] = useState<{ workspaceId: string; branding: Branding } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!workspaceId) return undefined;
    const controller = new AbortController();
    let current = true;
    loadWorkspaceBranding(controller.signal)
      .then((branding) => { if (current) setLoaded({ workspaceId, branding }); })
      .catch(() => { if (current) setLoaded({ workspaceId, branding: NEUTRAL_BRANDING }); });
    return () => { current = false; controller.abort(); };
  }, [workspaceId, reloadToken]);

  const reload = useCallback(async () => setReloadToken((value) => value + 1), []);

  const value = useMemo<BrandingContextValue>(() => {
    const matches = loaded && workspaceId && loaded.workspaceId === workspaceId;
    const branding = { ...(matches ? loaded.branding : NEUTRAL_BRANDING), name: workspaceName };
    return { branding, displayName: workspaceName ?? config.appName, loading: !matches, reload };
  }, [loaded, workspaceId, workspaceName, reload]);

  const style = useMemo(() => brandingCssVars(value.branding) as React.CSSProperties, [value.branding]);

  useDocumentBranding(value.displayName, value.branding.faviconUrl, value.branding.appearance);

  return (
    <BrandingContext.Provider value={value}>
      <div className="contents" style={style} data-brand-workspace={workspaceId ?? undefined} data-appearance={value.branding.appearance}>{children}</div>
    </BrandingContext.Provider>
  );
}

/** Applies the title and favicon, and restores the previous ones when the tenant shell unmounts (switch / platform mode). */
export function useDocumentBranding(displayName: string, faviconUrl: string | null, appearance: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${displayName} · ${config.appName}`;
    return () => { document.title = previousTitle; };
  }, [displayName]);

  useEffect(() => {
    if (!faviconUrl) return undefined;
    const link = document.createElement('link');
    link.rel = 'icon';
    link.href = faviconUrl;
    link.setAttribute('data-brand-favicon', 'true');
    document.head.appendChild(link);
    return () => { link.remove(); };
  }, [faviconUrl]);

  useEffect(() => {
    const previous = document.documentElement.style.colorScheme;
    document.documentElement.style.colorScheme = appearance === 'dark' ? 'dark' : appearance === 'system' ? 'light dark' : 'light';
    return () => { document.documentElement.style.colorScheme = previous; };
  }, [appearance]);
}
