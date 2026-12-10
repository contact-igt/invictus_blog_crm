'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from './auth-provider';
import { CHANGE_PASSWORD_ROUTE } from '@/lib/workspace-routes';

const loading = <div className="grid min-h-screen place-items-center bg-[var(--brand-page)] text-sm font-semibold text-[var(--brand-navy)]">Checking admin session...</div>;

/** Requires a signed-in user. A pending mandatory password change confines the user to the change-password screen. */
export function AuthGuard({ children }: Readonly<{ children: React.ReactNode }>) {
  const { status, passwordChangeRequired, retrySession } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const mustChange = status === 'authenticated' && passwordChangeRequired && pathname !== CHANGE_PASSWORD_ROUTE;

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
    else if (mustChange) router.replace(CHANGE_PASSWORD_ROUTE);
  }, [mustChange, router, status]);

  if (status === 'loading') return loading;
  if (status === 'unavailable') {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--brand-page)] px-4 text-center text-[var(--brand-navy)]">
        <div className="max-w-sm space-y-4">
          <p className="text-sm font-semibold">We could not reach the server to check your session.</p>
          <p className="text-xs">You have not been signed out. Check your connection and try again.</p>
          <button type="button" className="rounded-lg bg-[var(--brand-navy)] px-4 py-2 text-sm font-semibold text-white" onClick={() => { void retrySession(); }}>Try again</button>
        </div>
      </div>
    );
  }
  if (status === 'unauthenticated' || mustChange) return null;
  return <>{children}</>;
}
