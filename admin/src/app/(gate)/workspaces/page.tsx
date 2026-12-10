'use client';

import { useAuth } from '@/components/auth/auth-provider';
import { WorkspaceList } from '@/components/workspace/workspace-list';
import { Button } from '@/components/ui/button';

export default function WorkspacesPage() {
  const { logout, admin } = useAuth();
  return (
    <section className="rounded-2xl border border-slate-200 bg-slate-100/60 p-6 shadow-sm sm:p-8" aria-label="Select workspace">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-sky-600">Workspace</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-950">Choose a workspace</h1>
      <p className="mt-2 text-sm leading-6 text-slate-500">Signed in as {admin?.email}. Select the client workspace you want to work in.</p>
      <div className="mt-6"><WorkspaceList /></div>
      <div className="mt-6 border-t border-slate-200 pt-4"><Button variant="ghost" size="sm" onClick={() => void logout()}>Sign out</Button></div>
    </section>
  );
}
