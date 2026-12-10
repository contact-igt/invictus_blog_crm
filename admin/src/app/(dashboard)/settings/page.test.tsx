import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsPage from './page';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const role = vi.hoisted(() => ({ value: 'client_admin', workspace: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }));
const svc = vi.hoisted(() => ({ getClientSettings: vi.fn(), updateClientSettings: vi.fn() }));
const media = vi.hoisted(() => ({ listMediaAssets: vi.fn(), getMediaAsset: vi.fn(), uploadMediaAsset: vi.fn() }));
const reload = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock('@/components/auth/auth-provider', async () => {
  const { withCaps } = await import('@/test/auth-caps');
  return { useAuth: () => ({ ...withCaps({ admin: { id: '1', name: 'A', role: role.value } }), workspaceContext: { client: { public_id: role.workspace, name: 'Client A' } } }) };
});
vi.mock('@/components/branding/branding-provider', () => ({ useBranding: () => ({ branding: { logoUrl: null, faviconUrl: null }, reload }) }));
vi.mock('@/contexts/toast-context', () => ({ useToast: () => toast }));
vi.mock('@/services/settings.service', () => svc);
vi.mock('@/services/media.service', () => media);

const base = { client_display_name: 'Acme', logo_media_id: null, favicon_media_id: null, primary_theme_colour: '#112233', secondary_theme_colour: null, appearance: 'light', blog_display_title: null, blog_description: null, website_url: null, public_contact_information: null, newsletter_sender_display_name: null, newsletter_reply_to_email: null };

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    role.value = 'client_admin';
    role.workspace = A;
    svc.getClientSettings.mockResolvedValue({ settings: base, public_keys: [] });
    media.listMediaAssets.mockResolvedValue({ items: [{ id: '77', status: 'active', original_file_name: 'logo.png', original_url: 'https://cdn.test/logo.png', alt_text: null, variants: {} }], pagination: { total_pages: 1 } });
  });
  afterEach(cleanup);

  it('viewer and author get read-only access: disabled fields, no save button', async () => {
    for (const r of ['viewer', 'author']) {
      role.value = r;
      const { unmount } = render(<SettingsPage />);
      await screen.findByLabelText('Company name');
      expect(screen.getByLabelText('Company name')).toHaveValue('Client A');
      expect(screen.getByLabelText('Company name')).toHaveAttribute('readonly');
      expect(screen.getByLabelText('Primary colour')).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
      expect(screen.getByText(/read-only access/)).toBeInTheDocument();
      unmount();
    }
  });

  it('client admin saves only changed settings with no tenant fields, then reloads branding', async () => {
    svc.updateClientSettings.mockResolvedValue({ settings: { ...base, primary_theme_colour: '#abcdef' }, public_keys: [] });
    render(<SettingsPage />);
    const user = userEvent.setup();
    const colour = await screen.findByLabelText('Primary colour');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await user.clear(colour); await user.type(colour, '#ABCDEF');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(svc.updateClientSettings).toHaveBeenCalledTimes(1));
    const body = svc.updateClientSettings.mock.calls[0][0];
    expect(body).toEqual({ primary_theme_colour: '#ABCDEF' });
    expect(screen.queryByLabelText('Sender display name')).toBeNull();
    expect(screen.queryByLabelText('Favicon')).toBeNull();
    expect(Object.keys(body)).not.toContain('client_id');
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it('rejects an invalid colour locally without calling the API', async () => {
    render(<SettingsPage />);
    const user = userEvent.setup();
    const colour = await screen.findByLabelText('Primary colour');
    await user.clear(colour); await user.type(colour, 'blue');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/6-digit hex/)).toBeInTheDocument();
    expect(svc.updateClientSettings).not.toHaveBeenCalled();
  });

  it('selects a logo from the tenant media picker and submits its media id; clearing sends null', async () => {
    svc.updateClientSettings.mockResolvedValue({ settings: { ...base, logo_media_id: '77' }, public_keys: [] });
    render(<SettingsPage />);
    const user = userEvent.setup();
    expect(await screen.findByText('No logo uploaded')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Select from media library' }));
    await user.click(await screen.findByRole('button', { name: 'logo.png' }));
    expect(screen.getByAltText('Current brand logo')).toHaveAttribute('src', 'https://cdn.test/logo.png');
    expect(media.listMediaAssets).toHaveBeenCalledWith(expect.objectContaining({ status: 'active' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(svc.updateClientSettings).toHaveBeenCalledWith({ logo_media_id: '77' }));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    svc.updateClientSettings.mockResolvedValue({ settings: base, public_keys: [] });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(svc.updateClientSettings).toHaveBeenLastCalledWith({ logo_media_id: null }));
  });

  it('loads the saved logo by media id and displays an unavailable state on error', async () => {
    svc.getClientSettings.mockResolvedValue({ settings: { ...base, logo_media_id: '77' }, public_keys: [] });
    media.getMediaAsset.mockResolvedValue({ id: '77', status: 'active', original_file_name: 'saved.png', original_url: 'https://cdn.test/saved.png' });
    const { unmount } = render(<SettingsPage />);
    expect(await screen.findByAltText('Current brand logo')).toHaveAttribute('src', 'https://cdn.test/saved.png');
    expect(screen.getByText('Uploaded')).toBeInTheDocument();
    expect(screen.getByAltText('Current brand logo')).toHaveClass('object-contain');
    fireEvent.error(screen.getByAltText('Current brand logo'));
    expect(screen.getByRole('alert')).toHaveTextContent('could not be displayed');
    unmount();
    media.getMediaAsset.mockRejectedValue(new Error('unavailable'));
    render(<SettingsPage />);
    expect(await screen.findByText(/saved logo could not be loaded/)).toBeInTheDocument();
  });

  it('uploads a device image and previews it before saving the reference', async () => {
    media.uploadMediaAsset.mockResolvedValue({ id: '88', status: 'active', original_file_name: 'new.png', original_url: 'https://cdn.test/new.png' });
    render(<SettingsPage />);
    const user = userEvent.setup();
    await screen.findByText('No logo uploaded');
    await user.upload(screen.getByLabelText('Upload logo file'), new File(['image'], 'new.png', { type: 'image/png' }));
    expect(await screen.findByAltText('Current brand logo')).toHaveAttribute('src', 'https://cdn.test/new.png');
    expect(svc.updateClientSettings).not.toHaveBeenCalled();
    expect(media.uploadMediaAsset).toHaveBeenCalledTimes(1);
  });

  it('does not show an old workspace logo after a workspace switch', async () => {
    svc.getClientSettings.mockResolvedValueOnce({ settings: { ...base, logo_media_id: '77' }, public_keys: [] }).mockResolvedValueOnce({ settings: base, public_keys: [] });
    let resolveOld!: (value: unknown) => void;
    media.getMediaAsset.mockReturnValue(new Promise((resolve) => { resolveOld = resolve; }));
    const { rerender } = render(<SettingsPage />);
    await screen.findByText('Loading logo…');
    role.workspace = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    rerender(<SettingsPage />);
    await screen.findByText('No logo uploaded');
    resolveOld({ id: '77', status: 'active', original_url: 'https://cdn.test/old.png' });
    await waitFor(() => expect(screen.queryByAltText('Current brand logo')).toBeNull());
  });

  it('preserves hidden settings and maps website validation errors', async () => {
    svc.getClientSettings.mockResolvedValue({ settings: { ...base, public_contact_information: { email: 'a@b.co' } }, public_keys: [] });
    const { ApiClientError } = await import('@/services/api-client');
    svc.updateClientSettings.mockRejectedValue(new ApiClientError('Validation failed', 422, undefined, [{ field: 'website_url', message: 'Use an http(s) URL' }]));
    render(<SettingsPage />);
    fireEvent.change(await screen.findByLabelText('Website URL'), { target: { value: 'ftp://x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(svc.updateClientSettings).toHaveBeenCalledWith({ website_url: 'ftp://x' }));
    expect(await screen.findByText('Use an http(s) URL')).toBeInTheDocument();
  });
});
