'use client';

import { ArrowLeft, KeyRound, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { ClientPicker } from '@/components/platform/client-picker';
import { LoadError, Skeletons, TemporaryPasswordDialog, errorText, formatDate } from '@/components/platform/platform-ui';
import { useLoad } from '@/components/platform/use-platform-data';
import { UserFormModal, roleOptions } from '@/components/platform/user-form-modal';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { SectionCard } from '@/components/ui/card';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Modal } from '@/components/ui/modal';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { platformApi } from '@/services/platform.service';
import type { MembershipRole, MembershipStatus, TemporaryCredential, UserMembership } from '@/types/platform';

export default function UserDetailPage() {
  const params = useParams<{ userId: string }>();
  const userId = String(params.userId);
  const { hasPlatformCapability, admin } = useAuth();
  const canManageUsers = hasPlatformCapability('platform:users:manage');
  const canManageMemberships = hasPlatformCapability('platform:memberships:manage');
  const { data, error, loading, reload } = useLoad((signal) => platformApi.getUser(userId, { signal }), [userId]);
  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [confirm, setConfirm] = useState<'recover' | 'deactivate' | { revoke: UserMembership } | null>(null);
  const [credential, setCredential] = useState<TemporaryCredential | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setActionError(null);
    try { await action(); reload(); } catch (failure) { setActionError(errorText(failure)); } finally { setBusy(false); setConfirm(null); }
  }

  const user = data?.user;
  // Super Admin accounts are protected: the backend rejects every management action on them, so the UI offers none.
  const protectedAccount = user?.platform_role === 'super_admin';
  const isSelf = user?.id === admin?.id;

  return (
    <>
      <Link href="/platform/users" className="mb-3 inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:underline"><ArrowLeft size={13} aria-hidden="true" />All users</Link>
      {error ? <LoadError error={error} onRetry={reload} /> : null}
      {loading && !user && <Skeletons rows={3} />}
      {user && data && (
        <>
          <PageHeader title={user.name} description={`${user.email} · ${protectedAccount ? 'Platform Super Admin' : 'Client user'}`}
            action={<><StatusBadge status={user.status} />
              {canManageUsers && !protectedAccount && <Button variant="outline" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" />Edit</Button>}
              {canManageUsers && !protectedAccount && !isSelf && (user.status === 'active'
                ? <Button variant="destructive" onClick={() => setConfirm('deactivate')}>Deactivate</Button>
                : <Button onClick={() => void run(async () => { await platformApi.setUserStatus(userId, 'active'); })} isLoading={busy}>Activate</Button>)}
              {canManageUsers && !protectedAccount && !isSelf && user.status !== 'blocked' && <Button variant="secondary" onClick={() => setConfirm('recover')}><KeyRound size={14} aria-hidden="true" />Reset password</Button>}</>} />
          {actionError && <Alert variant="error" className="mb-4">{actionError}</Alert>}
          {protectedAccount && <Alert variant="info" className="mb-4">Platform Super Admin accounts cannot be edited, deactivated or recovered through this panel.</Alert>}
          <SectionCard title="Account"><dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            <div><dt className="text-slate-500">Last sign-in</dt><dd className="font-semibold text-slate-900">{formatDate(user.last_login_at)}</dd></div>
            <div><dt className="text-slate-500">Created</dt><dd className="font-semibold text-slate-900">{formatDate(user.created_at)}</dd></div>
            <div><dt className="text-slate-500">Password change</dt><dd className="font-semibold text-slate-900">{user.password_change_required ? 'Required at next sign-in' : 'Not required'}</dd></div>
            <div><dt className="text-slate-500">Lockout</dt><dd className="font-semibold text-slate-900">{user.is_locked ? 'Temporarily locked' : 'Not locked'}</dd></div></dl></SectionCard>
          <SectionCard title="Client workspaces" className="mt-4" action={canManageMemberships && !protectedAccount ? <Button size="sm" onClick={() => setAssigning(true)}><Plus size={14} aria-hidden="true" />Assign</Button> : undefined}>
            {data.memberships.length === 0 ? <p className="text-sm text-slate-500">{protectedAccount ? 'Super Admins reach every active workspace without memberships.' : 'This user has no workspace access.'}</p> : (
              <ul className="divide-y divide-slate-100">{data.memberships.map((membership) => (
                <MembershipRow key={membership.client.public_id} membership={membership} editable={canManageMemberships && !protectedAccount} busy={busy}
                  onChange={(patch) => void run(async () => { await platformApi.updateMembership(userId, membership.client.public_id, patch); })}
                  onRevoke={() => setConfirm({ revoke: membership })} />))}</ul>)}
          </SectionCard>
          {editing && <UserFormModal user={user} onClose={() => setEditing(false)} onUpdated={() => { setEditing(false); reload(); }} />}
          {assigning && <AssignModal userId={userId} existing={data.memberships.map((m) => m.client.public_id)} onClose={() => setAssigning(false)} onAssigned={() => { setAssigning(false); reload(); }} />}
          <ConfirmationDialog isOpen={confirm === 'deactivate'} onClose={() => setConfirm(null)} isLoading={busy} variant="destructive" title="Deactivate this user?" confirmText="Deactivate"
            message="The user is signed out everywhere and cannot sign in until reactivated." onConfirm={() => run(async () => { await platformApi.setUserStatus(userId, 'inactive'); })} />
          <ConfirmationDialog isOpen={confirm === 'recover'} onClose={() => setConfirm(null)} isLoading={busy} variant="warning" title="Reset this user's password?" confirmText="Generate temporary password"
            message="A one-time temporary password is generated, the current password stops working, and all of the user's sessions end. The user must choose a new password at next sign-in."
            onConfirm={() => run(async () => { setCredential(await platformApi.recoverPassword(userId)); })} />
          <ConfirmationDialog isOpen={typeof confirm === 'object' && confirm !== null} onClose={() => setConfirm(null)} isLoading={busy} variant="destructive" title="Revoke workspace access?" confirmText="Revoke access"
            message={typeof confirm === 'object' && confirm ? `${user.name} will lose access to ${confirm.revoke.client.client_name}.` : ''}
            onConfirm={() => typeof confirm === 'object' && confirm ? run(async () => { await platformApi.revokeMembership(userId, confirm.revoke.client.public_id); }) : undefined} />
          <TemporaryPasswordDialog credential={credential} onClose={() => setCredential(null)} />
        </>
      )}
    </>
  );
}

function MembershipRow({ membership, editable, busy, onChange, onRevoke }: Readonly<{ membership: UserMembership; editable: boolean; busy: boolean; onChange: (patch: { role?: MembershipRole; status?: MembershipStatus }) => void; onRevoke: () => void }>) {
  const { client } = membership;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0"><Link href={`/platform/clients/${client.public_id}`} className="truncate text-sm font-bold text-slate-900 hover:underline">{client.client_name}</Link><p className="text-xs text-slate-500">{client.client_slug} · client {client.status}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        {editable ? <Select aria-label={`Role in ${client.client_name}`} value={membership.role} disabled={busy} onChange={(event) => onChange({ role: event.target.value as MembershipRole })} options={roleOptions} />
          : <span className="text-xs font-semibold capitalize text-slate-600">{membership.role.replace('_', ' ')}</span>}
        <StatusBadge status={membership.status} size="sm" />
        {editable && <Button size="sm" variant="outline" disabled={busy} onClick={() => onChange({ status: membership.status === 'active' ? 'inactive' : 'active' })}>{membership.status === 'active' ? 'Suspend' : 'Reactivate'}</Button>}
        {editable && <Button size="sm" variant="ghost" disabled={busy} onClick={onRevoke}>Revoke</Button>}
      </div>
    </li>
  );
}

function AssignModal({ userId, existing, onClose, onAssigned }: Readonly<{ userId: string; existing: string[]; onClose: () => void; onAssigned: () => void }>) {
  const [clientId, setClientId] = useState('');
  const [role, setRole] = useState<MembershipRole>('editor');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!clientId) return setError('Choose a client workspace.');
    setSaving(true);
    setError(null);
    try { await platformApi.assignMembership(userId, { client_public_id: clientId, role }); onAssigned(); }
    catch (failure) { setError(errorText(failure)); } finally { setSaving(false); }
  }
  return (
    <Modal isOpen onClose={onClose} title="Assign to a client workspace" maxWidth="md" footer={<><Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={() => void save()} isLoading={saving}>Assign</Button></>}>
      <div className="space-y-4">
        <ClientPicker id="assign-client" label="Client workspace" value={clientId} onChange={setClientId} excludeIds={existing} />
        <Select id="assign-role" label="Role" value={role} onChange={(event) => setRole(event.target.value as MembershipRole)} options={roleOptions} />
        {error && <Alert variant="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
