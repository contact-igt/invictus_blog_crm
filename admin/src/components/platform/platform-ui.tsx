'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth/auth-provider';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { ApiClientError } from '@/services/api-client';
import { TENANT_HOME } from '@/lib/workspace-routes';
import type { PlatformClient, TemporaryCredential } from '@/types/platform';

export function errorText(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (error instanceof ApiClientError) {
    if (error.status === 401) return 'Your session has expired. Please sign in again.';
    if (error.status === 403) return 'You do not have permission to do that.';
    if (error.status === 404) return 'That record was not found.';
    if ((error.status === 400 || error.status === 422) && error.errors[0]?.message) return `${error.errors[0].field ? `${error.errors[0].field}: ` : ''}${error.errors[0].message}`;
    if (error.status && error.status < 500 && error.message) return error.message;
    if (!error.status && error.message) return error.message;
  }
  return fallback;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function LoadError({ error, onRetry }: Readonly<{ error: unknown; onRetry?: () => void }>) {
  return <Alert variant="error" action={onRetry ? <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button> : undefined}>{errorText(error, 'We could not load this data.')}</Alert>;
}

export function Skeletons({ rows = 4 }: Readonly<{ rows?: number }>) {
  return <div className="space-y-2" aria-busy="true" aria-label="Loading">{Array.from({ length: rows }, (_, index) => <div key={index} className="h-14 animate-pulse rounded-xl bg-slate-100" />)}</div>;
}

/** Opens an ACTIVE client workspace. The backend verifies authorization; this never guesses or defaults a client. */
export function OpenWorkspaceButton({ client, size = 'sm' }: Readonly<{ client: Pick<PlatformClient, 'public_id' | 'status'>; size?: 'sm' | 'md' }>) {
  const { selectWorkspace } = useAuth();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (client.status !== 'active') return null;
  async function open() {
    setPending(true);
    setError(null);
    try {
      await selectWorkspace(client.public_id);
      router.replace(TENANT_HOME);
    } catch (openError) {
      setError(errorText(openError, 'We could not open that workspace.'));
    } finally {
      setPending(false);
    }
  }
  return <span className="inline-flex flex-col items-end gap-1"><Button size={size} variant="secondary" isLoading={pending} onClick={() => void open()}>Open workspace</Button>{error && <span role="alert" className="text-xs text-rose-600">{error}</span>}</span>;
}

/**
 * Shows a generated temporary password exactly once. The value lives only in the parent's component state: it is never
 * written to storage, URLs or logs, and closing the dialog discards it.
 */
export function TemporaryPasswordDialog({ credential, onClose }: Readonly<{ credential: TemporaryCredential | null; onClose: () => void }>) {
  const [copied, setCopied] = useState(false);
  if (!credential) return null;
  async function copy() {
    try { await navigator.clipboard.writeText(credential!.temporary_password); setCopied(true); } catch { setCopied(false); }
  }
  return (
    <Modal isOpen onClose={() => { setCopied(false); onClose(); }} title="Temporary password" description={`For ${credential.user.name} (${credential.user.email})`} maxWidth="md"
      footer={<Button onClick={() => { setCopied(false); onClose(); }}>I have saved it</Button>}>
      <div className="space-y-4">
        <Alert variant="warning">This password is shown only once and cannot be retrieved later. Share it securely. The user must change it at first sign-in, and all of their existing sessions were ended.</Alert>
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <code data-testid="temporary-password" className="min-w-0 flex-1 break-all text-sm font-semibold text-slate-900">{credential.temporary_password}</code>
          <Button size="sm" variant="outline" onClick={() => void copy()} aria-label="Copy temporary password">{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}</Button>
        </div>
      </div>
    </Modal>
  );
}
