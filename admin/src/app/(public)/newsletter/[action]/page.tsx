'use client';

import { Suspense, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { confirmPublicNewsletterAction } from '@/services/public-blog.service';
import { Button } from '@/components/ui/button';

function NewsletterAction() {
  const params = useParams();
  const search = useSearchParams();
  const action = String(params.action ?? '');
  const client = search.get('client_public_id') ?? '';
  const token = search.get('token') ?? '';
  const [status, setStatus] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  if (!['verify', 'unsubscribe', 'resubscribe'].includes(action) || !client || !token) return <p>This newsletter link is invalid.</p>;
  const label = action === 'unsubscribe' ? 'Unsubscribe' : action === 'resubscribe' ? 'Confirm resubscription' : 'Confirm subscription';
  async function submit() {
    setStatus('busy');
    try { await confirmPublicNewsletterAction(client, action as 'verify' | 'unsubscribe' | 'resubscribe', token); setStatus('done'); }
    catch { setStatus('error'); }
  }
  return <main className="mx-auto max-w-lg space-y-4 p-8"><h1 className="text-2xl font-bold">{label}</h1>{status === 'done' ? <p>Your request was completed.</p> : <><p>Confirm that you want to {label.toLowerCase()}.</p><Button type="button" onClick={() => void submit()} isLoading={status === 'busy'}>{label}</Button>{status === 'error' && <p role="alert">This link could not be processed. It may be invalid or expired.</p>}</>}</main>;
}

export default function NewsletterActionPage() {
  return <Suspense fallback={<p>Loading…</p>}><NewsletterAction /></Suspense>;
}
