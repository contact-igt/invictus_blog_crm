'use client';

import { LockKeyhole } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth/auth-provider';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/services/api-client';

function messageForError(error: unknown) {
  if (error instanceof ApiClientError) {
    if (error.status === 401) return 'The current password is incorrect.';
    if (error.status === 422 || error.status === 400) return error.errors[0]?.message ?? 'Please check the new password and try again.';
  }
  return 'We could not change your password. Please try again in a moment.';
}

export default function ChangePasswordPage() {
  const { admin, passwordChangeRequired, completePasswordChange, logout } = useAuth();
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!current || !next) { setError('Enter your current and new password.'); return; }
    if (next.length < 8) { setError('The new password must be at least 8 characters.'); return; }
    if (next !== confirm) { setError('The new passwords do not match.'); return; }
    if (next === current) { setError('The new password must be different from the current password.'); return; }
    setSubmitting(true);
    try { router.replace(await completePasswordChange(current, next)); }
    catch (changeError) { setError(messageForError(changeError)); }
    finally { setSubmitting(false); }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8" aria-label="Change password">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-sky-600">{passwordChangeRequired ? 'Action required' : 'Account'}</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-950">Change your password</h1>
      <p className="mt-2 text-sm leading-6 text-slate-500">{passwordChangeRequired ? 'You must replace your temporary password before you can continue.' : 'Choose a new password.'} You will be signed in again afterwards.</p>
      <form className="mt-6 space-y-5" onSubmit={submit} noValidate>
        <Input id="current-password" label={passwordChangeRequired ? 'Temporary password' : 'Current password'} type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} leftIcon={<LockKeyhole size={16} aria-hidden="true" />} />
        <Input id="new-password" label="New password" type="password" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} leftIcon={<LockKeyhole size={16} aria-hidden="true" />} />
        <Input id="confirm-password" label="Confirm new password" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} leftIcon={<LockKeyhole size={16} aria-hidden="true" />} />
        {error && <Alert variant="error">{error}</Alert>}
        <Button type="submit" variant="primary" size="lg" className="w-full" isLoading={submitting}>{submitting ? 'Updating…' : 'Update password'}</Button>
      </form>
      <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 text-xs text-slate-500"><span className="truncate">{admin?.email}</span><Button variant="ghost" size="sm" onClick={() => void logout()}>Sign out</Button></div>
    </section>
  );
}
