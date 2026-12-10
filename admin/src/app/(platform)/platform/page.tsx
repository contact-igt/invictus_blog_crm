'use client';

import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { LoadError, OpenWorkspaceButton, Skeletons } from '@/components/platform/platform-ui';
import { useLoad } from '@/components/platform/use-platform-data';
import { useAuth } from '@/components/auth/auth-provider';
import { platformApi } from '@/services/platform.service';

async function loadOverview(signal: AbortSignal) {
  const o = { signal };
  const [all, active, pending, inactive, users, activeUsers, inactiveUsers, recent] = await Promise.all([
    platformApi.listClients({ limit: 1 }, o), platformApi.listClients({ status: 'active', limit: 1 }, o),
    platformApi.listClients({ status: 'pending', limit: 1 }, o), platformApi.listClients({ status: 'inactive', limit: 1 }, o),
    platformApi.listUsers({ limit: 1 }, o), platformApi.listUsers({ status: 'active', limit: 1 }, o), platformApi.listUsers({ status: 'inactive', limit: 1 }, o),
    platformApi.listClients({ limit: 6 }, o)
  ]);
  return {
    clients: { total: all.pagination.total, active: active.pagination.total, pending: pending.pagination.total, inactive: inactive.pagination.total },
    users: { total: users.pagination.total, active: activeUsers.pagination.total, inactive: inactiveUsers.pagination.total },
    recent: recent.clients
  };
}

function Stat({ label, value, href }: Readonly<{ label: string; value: number; href?: string }>) {
  const body = <><p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-3xl font-semibold text-slate-900">{value}</p></>;
  return href ? <Link href={href} className="focus-ring block rounded-2xl"><Card interactive className="p-4">{body}</Card></Link> : <Card className="p-4">{body}</Card>;
}

export default function PlatformHomePage() {
  const { admin, hasPlatformCapability } = useAuth();
  const { data, error, loading, reload } = useLoad(loadOverview, []);
  return (
    <>
      <PageHeader title="Platform overview" description={`Platform mode · signed in as ${admin?.name ?? ''}. No client workspace is active.`} />
      {loading && <Skeletons rows={3} />}
      {error ? <LoadError error={error} onRetry={reload} /> : null}
      {data && (
        <div className="space-y-8">
          <section aria-label="Client statistics"><h2 className="mb-3 text-sm font-bold text-slate-900">Clients</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Total" value={data.clients.total} href="/platform/clients" /><Stat label="Active" value={data.clients.active} href="/platform/clients" />
              <Stat label="Pending" value={data.clients.pending} href="/platform/clients" /><Stat label="Inactive" value={data.clients.inactive} href="/platform/clients" />
            </div></section>
          {hasPlatformCapability('platform:users:read') && <section aria-label="User statistics"><h2 className="mb-3 text-sm font-bold text-slate-900">Users</h2>
            <div className="grid gap-3 sm:grid-cols-3"><Stat label="Total" value={data.users.total} href="/platform/users" /><Stat label="Active" value={data.users.active} href="/platform/users" /><Stat label="Inactive" value={data.users.inactive} href="/platform/users" /></div></section>}
          <section aria-label="Client workspaces">
            <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-bold text-slate-900">Client workspaces</h2><Link href="/platform/clients" className="text-xs font-semibold text-sky-600 hover:underline">View all</Link></div>
            {data.recent.length === 0 ? <EmptyState title="No clients yet" description="Create the first client to give a team its own workspace." /> : (
              <ul className="space-y-2">{data.recent.map((client) => (
                <li key={client.public_id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
                  <Link href={`/platform/clients/${client.public_id}`} className="min-w-0 hover:underline"><p className="truncate text-sm font-bold text-slate-900">{client.client_name}</p><p className="truncate text-xs text-slate-500">{client.client_slug}</p></Link>
                  <div className="flex shrink-0 items-center gap-3"><StatusBadge status={client.status} size="sm" /><OpenWorkspaceButton client={client} /></div>
                </li>))}</ul>)}
          </section>
        </div>
      )}
    </>
  );
}
