'use client';
import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { platformApi } from '@/services/platform.service';
import { ClientPicker } from './client-picker';
import { errorText } from './platform-ui';
import { PasswordInput } from './password-input';
import { membershipRoles, type MembershipRole, type PlatformUser } from '@/types/platform';
export const roleOptions = membershipRoles.map((role) => ({ label: role === 'client_admin' ? 'Client Admin' : role[0].toUpperCase() + role.slice(1), value: role }));
export function UserFormModal({ user, onClose, onCreated, onUpdated }: Readonly<{ user?: PlatformUser; onClose: () => void; onCreated?: (user: PlatformUser) => void; onUpdated?: (user: PlatformUser) => void }>) {
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [clientId, setClientId] = useState('');
  const [role, setRole] = useState<MembershipRole>('client_admin');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = user ? name !== user.name || email !== user.email : Boolean(name || email || password || clientId || role !== 'client_admin');
  function close() { if (!saving && (!dirty || window.confirm('Discard your unsaved changes?'))) onClose(); }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(null);
    if (!name.trim()) return setError('Full name is required.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address.');
    if (!user && (password.length < 12 || password.length > 128)) return setError('Password must contain 12–128 characters.');
    if (!user && !clientId) return setError('Select a company workspace.');
    setSaving(true);
    try {
      if (user) onUpdated?.((await platformApi.updateUser(user.id, { name: name.trim(), email: email.trim().toLowerCase() })).user);
      else { const created = await platformApi.createUser({ name: name.trim(), email: email.trim().toLowerCase(), password, memberships: [{ client_public_id: clientId, role }] }); setPassword(''); onCreated?.(created.user); }
    } catch (cause) { setError(errorText(cause)); } finally { setSaving(false); }
  }
  return <Drawer isOpen onClose={close} title={user ? 'Edit user' : 'Create user'} description={user ? 'Changing the email signs the user out everywhere.' : undefined} footer={<><Button variant="ghost" onClick={close} disabled={saving}>Cancel</Button><Button type="submit" form="user-form" isLoading={saving}>{user ? 'Save changes' : 'Create user'}</Button></>}>
    <form id="user-form" onSubmit={submit} className="space-y-4" noValidate>
      <Input label="Full name" value={name} onChange={(event) => setName(event.target.value)} maxLength={150} />
      <Input label="Email address" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={191} />
      {!user && <><PasswordInput value={password} onChange={setPassword} /><ClientPicker id="user-client" label="Company / Blog workspace" value={clientId} onChange={setClientId} /><Select label="Access role" value={role} onChange={(event) => setRole(event.target.value as MembershipRole)} options={roleOptions} /></>}
      {error && <Alert variant="error">{error}</Alert>}
    </form>
  </Drawer>;
}
