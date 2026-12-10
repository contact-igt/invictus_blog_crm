'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { LoadError, Skeletons, formatDate } from '@/components/platform/platform-ui';
import { Alert } from '@/components/ui/alert';
import { useDebounced, useLoad } from '@/components/platform/use-platform-data';
import { UserFormModal } from '@/components/platform/user-form-modal';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { SearchInput } from '@/components/ui/search-input';
import { Select } from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { platformApi } from '@/services/platform.service';

const LIMIT = 15;

export default function UsersPage() {
  const { hasPlatformCapability } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(false);
  const q = useDebounced(search.trim());
  const { data, error, loading, reload } = useLoad((signal) => platformApi.listUsers({ q, status, page, limit: LIMIT }, { signal }), [q, status, page]);
  const filtered = Boolean(q || status);

  return (
    <>
      <PageHeader title="Users" description="Client users belong to one or more client workspaces. Platform Super Admins are managed only through the local setup command."
        action={hasPlatformCapability('platform:users:manage') && hasPlatformCapability('platform:memberships:manage') ? <Button onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" />New user</Button> : undefined} />
      {created && <Alert variant="success">User created successfully.</Alert>}
      <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
        <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} onClear={() => { setSearch(''); setPage(1); }} placeholder="Search by name or email" aria-label="Search users" />
        <Select aria-label="Filter by status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} options={[{ label: 'All statuses', value: '' }, { label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }, { label: 'Blocked', value: 'blocked' }]} />
      </div>
      {error ? <LoadError error={error} onRetry={reload} /> : null}
      {loading && !data && <Skeletons />}
      {data && data.users.length === 0 && <EmptyState type={filtered ? 'search' : 'empty'} title={filtered ? 'No matching users' : 'No users yet'} description={filtered ? 'Try a different search or status filter.' : 'Create a user and assign them to a client workspace.'} />}
      {data && data.users.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">User</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Last sign-in</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{data.users.map((user) => (
              <tr key={user.id}>
                <td className="px-4 py-3"><Link href={`/platform/users/${user.id}`} className="font-bold text-slate-900 hover:underline">{user.name}</Link><p className="text-xs text-slate-500">{user.email}</p></td>
                <td className="px-4 py-3 text-slate-600">{user.platform_role === 'super_admin' ? 'Super Admin' : 'Client user'}{user.password_change_required ? <span className="ml-2 text-xs font-semibold text-amber-600">password change pending</span> : null}</td>
                <td className="px-4 py-3"><StatusBadge status={user.is_locked ? 'warning' : user.status} size="sm" />{user.is_locked && <span className="ml-2 text-xs text-amber-600">locked</span>}</td>
                <td className="px-4 py-3 text-slate-600">{formatDate(user.last_login_at)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {data && data.pagination.total > LIMIT && <div className="mt-4"><Pagination currentPage={page} totalPages={Math.ceil(data.pagination.total / LIMIT)} onPageChange={setPage} totalItems={data.pagination.total} itemLabel="users" /></div>}
      {creating && <UserFormModal onClose={() => setCreating(false)} onCreated={() => { setCreating(false); setCreated(true); setPage(1); reload(); }} />}
    </>
  );
}
