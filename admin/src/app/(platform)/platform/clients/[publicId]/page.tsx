'use client';

import { ArrowLeft, Pencil, Users, FileText, Image, LayoutTemplate, Mail, Settings } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { ClientFormModal } from '@/components/platform/client-form-modal';
import { LoadError, OpenWorkspaceButton, Skeletons, errorText, formatDate } from '@/components/platform/platform-ui';
import { useLoad } from '@/components/platform/use-platform-data';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { SectionCard } from '@/components/ui/card';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { StatusBadge } from '@/components/ui/status-badge';
import { platformApi } from '@/services/platform.service';

const Row = ({ label, value }: Readonly<{ label: string; value: React.ReactNode }>) => <div className="grid gap-1 py-3 text-sm sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-4"><dt className="text-slate-500">{label}</dt><dd className="min-w-0 break-all font-semibold text-slate-900 sm:text-right">{value}</dd></div>;

export default function ClientDetailPage() {
  const params = useParams<{ publicId: string }>();
  const publicId = String(params.publicId);
  const { hasPlatformCapability } = useAuth();
  const canManage = hasPlatformCapability('platform:clients:manage');
  const summary = useLoad((signal) => platformApi.getClientSummary(publicId, { signal }), [publicId]);
  const members = useLoad((signal) => platformApi.listClientMemberships(publicId, { signal }), [publicId]);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'active' | 'inactive' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function changeStatus(target: 'active' | 'inactive') {
    setBusy(true);
    setActionError(null);
    try { await platformApi.setClientStatus(publicId, target); setConfirm(null); summary.reload(); members.reload(); }
    catch (error) { setActionError(errorText(error)); }
    finally { setBusy(false); }
  }

  const client = summary.data?.client;
  const stats = summary.data?.summary;
  return (
    <>
      <Link href="/platform/clients" className="mb-3 inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:underline"><ArrowLeft size={13} aria-hidden="true" />All clients</Link>
      {summary.error ? <LoadError error={summary.error} onRetry={summary.reload} /> : null}
      {summary.loading && !client && <Skeletons rows={3} />}
      {client && stats && (
        <>
          <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-3"><h1 className="break-words text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{client.client_name}</h1><StatusBadge status={client.status} /></div><p className="mt-1 text-sm text-slate-500">{client.client_slug} · created {formatDate(client.created_at)}</p></div>
            <div className="flex flex-wrap items-center gap-2"><OpenWorkspaceButton client={client} size="md" />
              {canManage && <Button variant="outline" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" />Edit</Button>}
              {canManage && client.status !== 'active' && <Button onClick={() => setConfirm('active')}>Activate</Button>}
              {canManage && client.status === 'active' && <Button variant="destructive" onClick={() => setConfirm('inactive')}>Deactivate</Button>}</div>
          </div>
          {actionError && <Alert variant="error" className="mb-4">{actionError}</Alert>}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <SectionCard title="Details"><dl className="divide-y divide-slate-100">
              <Row label="Public ID" value={<code className="text-xs">{client.public_id}</code>} /><Row label="Slug (immutable)" value={client.client_slug} />
              <Row label="Public host" value={client.public_host ?? '—'} /><Row label="Updated" value={formatDate(client.updated_at)} /></dl></SectionCard>
            <SectionCard title="Workspace summary" subtitle="An overview of this client's workspace.">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  { label: 'Active members', value: stats.memberships.active, icon: Users },
                  { label: 'Inactive members', value: stats.memberships.inactive, icon: Users },
                  { label: 'Blogs', value: stats.content.blogs, icon: FileText },
                  { label: 'Media assets', value: stats.content.media_assets, icon: Image },
                  { label: 'Custom templates', value: stats.content.custom_templates, icon: LayoutTemplate },
                  { label: 'Subscribers', value: stats.content.newsletter_subscribers, icon: Users },
                  { label: 'Campaigns', value: stats.content.newsletter_campaigns, icon: Mail },
                  { label: 'Settings', value: stats.settings, icon: Settings }
                ].map(({ label, value, icon: Icon }) => <div key={label} className="min-w-0 rounded-xl border border-slate-100 bg-slate-50/80 p-3"><dt className="flex items-center gap-2 text-xs font-semibold text-slate-500"><Icon size={15} className="shrink-0 text-sky-600" aria-hidden="true" /><span>{label}</span></dt><dd className="mt-2 text-xl font-bold tabular-nums text-slate-900">{value}</dd></div>)}
              </dl>
            </SectionCard>
          </div>
          <SectionCard title="Members" subtitle="Manage roles and access from each user's page." className="mt-4">
            {members.error ? <LoadError error={members.error} onRetry={members.reload} /> : null}
            {members.loading && !members.data && <Skeletons rows={2} />}
            {members.data && members.data.memberships.length === 0 && <p className="text-sm text-slate-500">No users are assigned to this client yet.</p>}
            {members.data && members.data.memberships.length > 0 && <ul className="divide-y divide-slate-100">{members.data.memberships.map((m) => (
              <li key={m.user.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><Link href={`/platform/users/${m.user.id}`} className="block truncate text-sm font-bold text-slate-900 hover:underline">{m.user.name}</Link><p className="break-all text-xs text-slate-500">{m.user.email}</p></div>
                <div className="flex items-center gap-2"><span className="text-xs font-semibold capitalize text-slate-600">{m.role.replace('_', ' ')}</span><StatusBadge status={m.status} size="sm" /></div></li>))}</ul>}
          </SectionCard>
          {editing && <ClientFormModal client={client} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); summary.reload(); }} />}
          <ConfirmationDialog isOpen={confirm !== null} onClose={() => setConfirm(null)} isLoading={busy} variant={confirm === 'inactive' ? 'destructive' : 'info'}
            title={confirm === 'inactive' ? 'Deactivate this client?' : 'Activate this client?'} confirmText={confirm === 'inactive' ? 'Deactivate' : 'Activate'}
            message={confirm === 'inactive' ? 'Members lose access to this workspace and public pages stop resolving. Data is kept and the client can be reactivated.' : 'Members will be able to use this workspace and public pages will resolve again.'}
            onConfirm={() => confirm ? changeStatus(confirm) : undefined} />
        </>
      )}
    </>
  );
}
