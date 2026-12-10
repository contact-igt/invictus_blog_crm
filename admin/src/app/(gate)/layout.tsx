import { AuthGuard } from '@/components/auth/auth-guard';

/** Signed-in screens that are neither platform nor tenant pages (password change, workspace selection). */
export default function GateLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <AuthGuard><main className="grid min-h-screen place-items-center bg-slate-50 px-5 py-10"><div className="w-full max-w-lg">{children}</div></main></AuthGuard>;
}
