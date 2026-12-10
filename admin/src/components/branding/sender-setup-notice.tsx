'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { Alert } from '@/components/ui/alert';
import { getClientSettings } from '@/services/settings.service';

/** Warns when the active workspace has no website URL for newsletter links. */
export function SenderSetupNotice() {
  const { workspaceContext, hasCapability } = useAuth();
  const workspaceId = workspaceContext?.client.public_id ?? null;
  const [result, setResult] = useState<{ workspaceId: string; missing: string[] } | null>(null);

  useEffect(() => {
    if (!workspaceId || !hasCapability('settings:read')) return undefined;
    let current = true;
    const controller = new AbortController();
    getClientSettings({ signal: controller.signal })
      .then(({ settings }) => {
        const missing: string[] = [];
        if (!settings.website_url) missing.push('website URL');
        if (current) setResult({ workspaceId, missing });
      })
      .catch(() => undefined);
    return () => { current = false; controller.abort(); };
  }, [workspaceId, hasCapability]);

  if (!result || result.workspaceId !== workspaceId || result.missing.length === 0) return null;
  return (
    <Alert variant="warning" title="Newsletter sender is not set up" action={<Link href="/settings" className="focus-ring shrink-0 self-center rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-900">Open settings</Link>}>
      Missing: {result.missing.join(', ')}. Campaigns cannot be queued until these are configured.
    </Alert>
  );
}
