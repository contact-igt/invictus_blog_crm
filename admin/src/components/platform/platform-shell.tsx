'use client';

import { Building2, Gauge, LogOut, ShieldCheck, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/components/auth/auth-provider';
import config from '@/lib/config';
import type { PlatformCapability } from '@/lib/platform-capabilities';

const items: ReadonlyArray<{ label: string; href: string; icon: typeof Gauge; capability: PlatformCapability; exact?: boolean }> = [
  { label: 'Overview', href: '/platform', icon: Gauge, capability: 'platform:clients:read', exact: true },
  { label: 'Clients', href: '/platform/clients', icon: Building2, capability: 'platform:clients:read' },
  { label: 'Users', href: '/platform/users', icon: Users, capability: 'platform:users:read' }
];

/** Platform navigation, distinct from the tenant shell. It carries no workspace and renders no tenant data. */
export function PlatformShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const { admin, logout, hasPlatformCapability } = useAuth();
  const pathname = usePathname() ?? '/platform';
  const visible = items.filter((item) => hasPlatformCapability(item.capability));
  const isActive = (item: (typeof items)[number]) => (item.exact ? pathname === item.href : pathname.startsWith(item.href));
  return (
    <div className="min-h-screen bg-slate-50 lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="border-b border-slate-800 bg-slate-950 text-slate-100 lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
        <div className="flex h-16 items-center gap-2 border-b border-slate-800 px-5">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-sky-500 text-white"><ShieldCheck size={18} aria-hidden="true" /></span>
          <span><span className="block text-[10px] font-bold uppercase tracking-[0.18em] text-sky-400">{config.appName}</span><span className="block text-sm font-bold text-white">Platform</span></span>
        </div>
        <nav aria-label="Platform navigation" className="flex gap-1 overflow-x-auto px-3 py-3 lg:flex-col lg:py-6">
          {visible.map(({ label, href, icon: Icon, ...item }) => {
            const active = isActive({ label, href, icon: Icon, ...item });
            return <Link key={href} href={href} aria-current={active ? 'page' : undefined} className={`focus-ring flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors ${active ? 'bg-sky-500 text-white' : 'text-slate-300 hover:bg-slate-900 hover:text-white'}`}><Icon size={17} aria-hidden="true" />{label}</Link>;
          })}
        </nav>
        <div className="hidden border-t border-slate-800 p-4 lg:absolute lg:bottom-0 lg:block lg:w-full">
          <p className="truncate text-xs font-bold text-slate-200">{admin?.name}</p>
          <p className="truncate text-[11px] text-slate-400">{admin?.email}</p>
          <button type="button" onClick={() => void logout()} className="focus-ring mt-3 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold text-rose-300 hover:bg-slate-900"><LogOut size={15} aria-hidden="true" />Sign out</button>
        </div>
      </aside>
      <main id="main-content" className="min-w-0 px-4 py-6 sm:px-6 lg:px-8 lg:py-8"><div className="mx-auto w-full max-w-5xl">{children}</div>
        <div className="mx-auto mt-8 max-w-5xl lg:hidden"><button type="button" onClick={() => void logout()} className="focus-ring flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold text-rose-600"><LogOut size={15} aria-hidden="true" />Sign out</button></div>
      </main>
    </div>
  );
}
