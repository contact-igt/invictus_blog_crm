'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { ClientFormModal } from '@/components/platform/client-form-modal';
import { LoadError, OpenWorkspaceButton, Skeletons, formatDate } from '@/components/platform/platform-ui';
import { useDebounced, useLoad } from '@/components/platform/use-platform-data';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { SearchInput } from '@/components/ui/search-input';
import { Select } from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { platformApi } from '@/services/platform.service';

const LIMIT = 15;

export default function ClientsPage() {
  const { hasPlatformCapability } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(false);
  const q = useDebounced(search.trim());
  const { data, error, loading, reload } = useLoad((signal) => platformApi.listClients({ q, status, page, limit: LIMIT }, { signal }), [q, status, page]);
  const filtered = Boolean(q || status);

  return (
    <>
      <PageHeader title="Clients" description="Each client is an isolated workspace with its own users, content and newsletter."
        action={hasPlatformCapability('platform:clients:manage') && hasPlatformCapability('platform:users:manage') && hasPlatformCapability('platform:memberships:manage') ? <Button onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" />New client</Button> : undefined} />
      {created && <Alert variant="success">Client created successfully.</Alert>}
      <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
        <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} onClear={() => { setSearch(''); setPage(1); }} placeholder="Search by name or slug" aria-label="Search clients" />
        <Select aria-label="Filter by status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} options={[{ label: 'All statuses', value: '' }, { label: 'Active', value: 'active' }, { label: 'Pending', value: 'pending' }, { label: 'Inactive', value: 'inactive' }]} />
      </div>
      {error ? <LoadError error={error} onRetry={reload} /> : null}
      {loading && !data && <Skeletons />}
      {data && data.clients.length === 0 && <EmptyState type={filtered ? 'search' : 'empty'} title={filtered ? 'No matching clients' : 'No clients yet'} description={filtered ? 'Try a different search or status filter.' : 'Create the first client to give a team its own workspace.'} />}
      {data && data.clients.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Client</th><th className="px-4 py-3">Public host</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Created</th><th className="px-4 py-3 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{data.clients.map((client) => (
              <tr key={client.public_id}>
                <td className="px-4 py-3"><Link href={`/platform/clients/${client.public_id}`} className="font-bold text-slate-900 hover:underline">{client.client_name}</Link><p className="text-xs text-slate-500">{client.client_slug}</p></td>
                <td className="px-4 py-3 text-slate-600">{client.public_host ?? '—'}</td>
                <td className="px-4 py-3"><StatusBadge status={client.status} size="sm" /></td>
                <td className="px-4 py-3 text-slate-600">{formatDate(client.created_at)}</td>
                <td className="px-4 py-3"><div className="flex items-center justify-end gap-2"><Link href={`/platform/clients/${client.public_id}`} className="text-xs font-semibold text-sky-600 hover:underline">Details</Link><OpenWorkspaceButton client={client} /></div></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {data && data.pagination.total > LIMIT && <div className="mt-4"><Pagination currentPage={page} totalPages={Math.ceil(data.pagination.total / LIMIT)} onPageChange={setPage} totalItems={data.pagination.total} itemLabel="clients" /></div>}
      {creating && <ClientFormModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); setCreated(true); setPage(1); reload(); }} />}
    </>
  );
}
