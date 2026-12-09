import { AuthGuard } from '@/components/auth/auth-guard';
import { PlatformGuard } from '@/components/auth/platform-guard';
import { PlatformShell } from '@/components/platform/platform-shell';

export default function PlatformLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <AuthGuard><PlatformGuard><PlatformShell>{children}</PlatformShell></PlatformGuard></AuthGuard>;
}
