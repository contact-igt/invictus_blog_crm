import { AuthGuard } from '@/components/auth/auth-guard';
import { TenantGuard } from '@/components/auth/tenant-guard';
import { BrandingProvider } from '@/components/branding/branding-provider';
import { AdminShell } from '@/components/layout/admin-shell';

export default function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <AuthGuard><TenantGuard><BrandingProvider><AdminShell>{children}</AdminShell></BrandingProvider></TenantGuard></AuthGuard>;
}
