'use client';

import { Fragment, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from './auth-provider';
import { PLATFORM_HOME, WORKSPACE_PICKER } from '@/lib/workspace-routes';

const message = (text: string) => <div className="grid min-h-screen place-items-center bg-[var(--brand-page)] px-4 text-center text-sm font-semibold text-[var(--brand-navy)]">{text}</div>;

/**
 * Tenant pages render only for a backend-verified workspace. Children are keyed by the workspace id, so switching clients
 * unmounts every tenant page (and its local state) instead of ever showing the previous client's data.
 */
export function TenantGuard({ children }: Readonly<{ children: React.ReactNode }>) {
  const { status, workspace, workspaceContext, workspaceStatus, refreshCurrentAdmin } = useAuth();
  const router = useRouter();
  const mode = workspace?.mode ?? null;
  const needsRedirect = status === 'authenticated' && workspaceStatus !== 'loading' && mode !== null && mode !== 'selected';

  useEffect(() => {
    if (!needsRedirect) return;
    router.replace(mode === 'platform' ? PLATFORM_HOME : WORKSPACE_PICKER);
  }, [mode, needsRedirect, router]);

  if (status !== 'authenticated') return null;
  if (needsRedirect) return null;
  if (workspaceStatus === 'error') {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--brand-page)] px-4 text-center">
        <div className="space-y-3 text-sm text-[var(--brand-navy)]"><p className="font-semibold">We could not verify your workspace.</p><button type="button" className="focus-ring rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white" onClick={() => void refreshCurrentAdmin().catch(() => undefined)}>Try again</button></div>
      </div>
    );
  }
  if (!workspaceContext || workspaceStatus !== 'ready') return message('Loading workspace...');
  return <Fragment key={workspaceContext.client.public_id}>{children}</Fragment>;
}
