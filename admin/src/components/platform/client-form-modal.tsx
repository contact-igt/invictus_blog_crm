'use client';
import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { platformApi } from '@/services/platform.service';
import { errorText } from './platform-ui';
import { roleOptions } from './user-form-modal';
import { PasswordInput } from './password-input';
import type { MembershipRole, PlatformClient } from '@/types/platform';

export function ClientFormModal({ client, onClose, onSaved }: Readonly<{ client?: PlatformClient; onClose: () => void; onSaved: (client: PlatformClient) => void }>) {
  const [name, setName] = useState(client?.client_name ?? '');
  const [host, setHost] = useState(client?.public_host ?? '');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<MembershipRole>('client_admin');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = client ? name !== client.client_name || host !== (client.public_host ?? '') : Boolean(name || fullName || email || password || role !== 'client_admin');
  function close() { if (!saving && (!dirty || window.confirm('Discard your unsaved changes?'))) onClose(); }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(null);
    if (!name.trim()) return setError('Company name is required.');
    if (!client && (!fullName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))) return setError('Enter a full name and valid email address.');
    if (!client && (password.length < 12 || password.length > 128)) return setError('Password must contain 12–128 characters.');
    setSaving(true);
    try {
      const result = client ? await platformApi.updateClient(client.public_id, { client_name: name.trim(), public_host: host.trim().toLowerCase() || null }) : await platformApi.createClient({ client_name: name.trim(), initial_status: 'active', administrator: { name: fullName.trim(), email: email.trim().toLowerCase(), role, password_method: 'manual', password } });
      setPassword(''); onSaved(result.client);
    } catch (cause) { setError(errorText(cause)); } finally { setSaving(false); }
  }
  return <Drawer isOpen onClose={close} title={client ? 'Edit client' : 'Create client'} footer={<><Button variant="ghost" onClick={close} disabled={saving}>Cancel</Button><Button type="submit" form="client-form" isLoading={saving}>{client ? 'Save changes' : 'Create client'}</Button></>}>
    <form id="client-form" onSubmit={submit} className="space-y-4" noValidate>
      <Input label="Company name" value={name} onChange={(event) => setName(event.target.value)} maxLength={191} />
      {client ? <><Input label="Slug" value={client.client_slug} disabled /><Input label="Public host (optional)" value={host} onChange={(event) => setHost(event.target.value)} /></> : <>
        <Input label="Full name" value={fullName} onChange={(event) => setFullName(event.target.value)} maxLength={150} />
        <Input label="Email address" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={191} />
        <PasswordInput value={password} onChange={setPassword} />
        <Select label="Access role" value={role} onChange={(event) => setRole(event.target.value as MembershipRole)} options={roleOptions} />
      </>}
      {error && <Alert variant="error">{error}</Alert>}
    </form>
  </Drawer>;
}
