'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from './auth-provider';
import { homeRouteFor } from '@/lib/workspace-routes';

/** Platform routes (platform capabilities, not legacy roles). Client users are sent back to their own area; the backend independently rejects them. */
export function PlatformGuard({ children }: Readonly<{ children: React.ReactNode }>) {
  const { status, workspace, passwordChangeRequired, hasPlatformCapability } = useAuth();
  const router = useRouter();
  const allowed = hasPlatformCapability('platform:clients:read');

  useEffect(() => {
    if (status === 'authenticated' && !allowed) router.replace(homeRouteFor({ passwordChangeRequired, mode: workspace?.mode ?? null }));
  }, [allowed, passwordChangeRequired, router, status, workspace?.mode]);

  if (status !== 'authenticated' || !allowed) return null;
  return <>{children}</>;
}
