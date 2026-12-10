/**
 * Verified active workspace for this browser tab (a client public id obtained from the backend, never configured or defaulted).
 * Changing it bumps an epoch, aborts in-flight tenant requests and clears tenant-specific browser state so nothing from the
 * previous client can be rendered or reused.
 */
let activeWorkspaceId: string | null = null;
let epoch = 0;
let controller = new AbortController();
const resetListeners = new Set<() => void>();

// Browser-side drafts and caches that belong to one client. Cleared on every workspace change and on sign-out.
const TENANT_STORAGE_PREFIXES = ['pixel-eye-custom-template-builder', 'invictus-tenant:'];

export function getActiveWorkspaceId(): string | null {
  return activeWorkspaceId;
}

export function getWorkspaceEpoch(): number {
  return epoch;
}

export function getWorkspaceSignal(): AbortSignal {
  return controller.signal;
}

/** Register cleanup for tenant-specific in-memory state (caches, query stores). Returns an unsubscribe function. */
export function onTenantStateReset(listener: () => void): () => void {
  resetListeners.add(listener);
  return () => resetListeners.delete(listener);
}

export function clearTenantBrowserState(): void {
  if (typeof window === 'undefined') return;
  for (const storage of [window.sessionStorage, window.localStorage]) {
    try {
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key && TENANT_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) keys.push(key);
      }
      keys.forEach((key) => storage.removeItem(key));
    } catch {
      /* storage unavailable */
    }
  }
}

/** Returns true when the workspace actually changed (and tenant state was reset). */
export function setActiveWorkspaceId(next: string | null): boolean {
  const normalized = next ? next.toLowerCase() : null;
  if (normalized === activeWorkspaceId) return false;
  activeWorkspaceId = normalized;
  epoch += 1;
  controller.abort();
  controller = new AbortController();
  clearTenantBrowserState();
  resetListeners.forEach((listener) => listener());
  return true;
}

export function resetWorkspaceStoreForTests(): void {
  activeWorkspaceId = null;
  epoch = 0;
  controller.abort();
  controller = new AbortController();
  resetListeners.clear();
}
