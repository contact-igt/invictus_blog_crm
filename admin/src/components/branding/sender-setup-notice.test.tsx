import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SenderSetupNotice } from './sender-setup-notice';

const context = vi.hoisted(() => ({ id: 'client-a' }));
const getClientSettings = vi.hoisted(() => vi.fn());
const hasCapability = vi.hoisted(() => () => true);
vi.mock('@/components/auth/auth-provider', () => ({ useAuth: () => ({ workspaceContext: { client: { public_id: context.id } }, hasCapability }) }));
vi.mock('@/services/settings.service', () => ({ getClientSettings }));

describe('newsletter setup notice', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); context.id = 'client-a'; });
  it('only warns about a missing website and clears the previous workspace warning', async () => {
    getClientSettings.mockResolvedValueOnce({ settings: { website_url: null } }).mockResolvedValueOnce({ settings: { website_url: 'https://example.test', newsletter_sender_display_name: null } });
    const { rerender } = render(<SenderSetupNotice />);
    expect(await screen.findByText(/Missing: website URL/)).toBeInTheDocument();
    context.id = 'client-b';
    rerender(<SenderSetupNotice />);
    await waitFor(() => expect(getClientSettings).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/Missing: website URL/)).toBeNull());
    expect(screen.queryByText(/sender display name/i)).toBeNull();
  });
});
