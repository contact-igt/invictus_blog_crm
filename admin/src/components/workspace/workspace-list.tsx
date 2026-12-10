'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth/auth-provider';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ApiClientError } from '@/services/api-client';
import { listWorkspaces } from '@/services/auth.service';
import { TENANT_HOME } from '@/lib/workspace-routes';
import type { WorkspaceSummary } from '@/types/auth';

const roleLabel = (role: string) => role.replace(/_/g, ' ');

/** Authorized workspaces from GET /auth/workspaces. Selecting one is verified by the backend before anything tenant-level renders. */
export function WorkspaceList() {
  const { selectWorkspace, workspace } = useAuth();
  const router = useRouter();
  const [items, setItems] = useState<WorkspaceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const activeId = workspace?.mode === 'selected' ? workspace.active_workspace?.client.public_id : null;

  useEffect(() => {
    let active = true;
    listWorkspaces().then((list) => { if (active) setItems(list); }).catch(() => { if (active) setError('We could not load your workspaces. Please try again.'); });
    return () => { active = false; };
  }, []);

  async function open(publicId: string) {
    setPending(publicId);
    setError(null);
    try {
      await selectWorkspace(publicId);
      router.replace(TENANT_HOME);
    } catch (selectError) {
      setError(selectError instanceof ApiClientError && selectError.status === 403 ? 'That workspace is not available to your account.' : 'We could not open that workspace. Please try again.');
    } finally {
      setPending(null);
    }
  }

  if (error && !items) return <Alert variant="error">{error}</Alert>;
  if (!items) return <p className="text-sm text-slate-500">Loading workspaces…</p>;
  if (items.length === 0) {
    return <Alert variant="warning" title="No workspace access">Your account is not assigned to an active client workspace. Contact your administrator to request access.</Alert>;
  }
  return (
    <div className="space-y-3">
      {error && <Alert variant="error">{error}</Alert>}
      <ul className="space-y-2" aria-label="Authorized workspaces">
        {items.map((item) => (
          <li key={item.public_id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="min-w-0"><p className="truncate text-sm font-bold text-slate-900">{item.name}</p><p className="text-xs capitalize text-slate-500">{roleLabel(item.role)}</p></div>
            <Button size="sm" variant={item.public_id === activeId ? 'secondary' : 'primary'} isLoading={pending === item.public_id} disabled={pending !== null} onClick={() => void open(item.public_id)}>{item.public_id === activeId ? 'Continue' : 'Open'}</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
