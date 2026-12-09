'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AuthGuard } from '@/components/auth/auth-guard';
import { useAuth } from '@/components/auth/auth-provider';
import { TenantGuard } from '@/components/auth/tenant-guard';
import { isCustomTemplateBuilderEnabled } from '@/lib/feature-flags';

function BuilderGate({ children }: Readonly<{ children: React.ReactNode }>) {
  const { status, hasCapability } = useAuth();
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    if (status === 'loading') return;

    if (status === 'unauthenticated') {
      router.replace('/login');
      return;
    }

    const flagEnabled = isCustomTemplateBuilderEnabled();
    const roleAllowed = hasCapability('template:create');

    if (!flagEnabled || !roleAllowed) {
      router.replace('/templates');
      return;
    }

    setAuthorized(true);
  }, [status, hasCapability, router]);

  if (status === 'loading' || !authorized) {
    return (
      <div className="grid min-h-screen place-items-center bg-slate-50 text-sm font-semibold text-slate-900">
        Checking builder authorization...
      </div>
    );
  }

  return <>{children}</>;
}

export default function BuilderLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <AuthGuard><TenantGuard><BuilderGate>{children}</BuilderGate></TenantGuard></AuthGuard>;
}
