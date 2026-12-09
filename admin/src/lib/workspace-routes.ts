import type { WorkspaceMode } from '@/types/auth';

export const PLATFORM_HOME = '/platform';
export const WORKSPACE_PICKER = '/workspaces';
export const TENANT_HOME = '/dashboard';
export const CHANGE_PASSWORD_ROUTE = '/change-password';

/** Where a signed-in user belongs. Pure routing: the backend still authorizes every request. */
export function homeRouteFor(input: { passwordChangeRequired: boolean; mode: WorkspaceMode | null }): string {
  if (input.passwordChangeRequired) return CHANGE_PASSWORD_ROUTE;
  switch (input.mode) {
    case 'selected': return TENANT_HOME;
    case 'platform': return PLATFORM_HOME;
    default: return WORKSPACE_PICKER;
  }
}
