import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrandingProvider, useBranding } from './branding-provider';
import { PublicBrandFrame } from './public-brand-frame';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const state = vi.hoisted(() => ({ workspace: null as null | { id: string; name: string } }));
const settingsMock = vi.hoisted(() => ({ getClientSettings: vi.fn() }));
const mediaMock = vi.hoisted(() => ({ getMediaAsset: vi.fn() }));
const publicMock = vi.hoisted(() => ({ getPublicClientSettings: vi.fn() }));

vi.mock('@/components/auth/auth-provider', () => ({
  useAuth: () => ({ workspaceContext: state.workspace ? { client: { public_id: state.workspace.id, name: state.workspace.name } } : null })
}));
vi.mock('@/services/settings.service', () => settingsMock);
vi.mock('@/services/media.service', () => mediaMock);
vi.mock('@/services/public-blog.service', () => publicMock);

const settings = (over: Record<string, unknown>) => ({ settings: { client_display_name: null, logo_media_id: null, favicon_media_id: null, primary_theme_colour: null, secondary_theme_colour: null, appearance: null, website_url: null, ...over } });

function Probe() {
  const { branding, displayName, loading } = useBranding();
  return <p data-testid="probe">{`${displayName}|${branding.primary}|${branding.logoUrl ?? 'nologo'}|${loading ? 'loading' : 'ready'}`}</p>;
}
const tree = () => <BrandingProvider><Probe /></BrandingProvider>;
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };

describe('tenant branding', () => {
  beforeEach(() => { vi.clearAllMocks(); state.workspace = { id: A, name: 'Client A' }; document.title = 'Original'; });
  afterEach(cleanup);

  it('applies the active workspace branding, title and favicon, then restores them on unmount (platform mode)', async () => {
    settingsMock.getClientSettings.mockResolvedValue(settings({ client_display_name: 'Acme A', primary_theme_colour: '#ff0000', logo_media_id: '5', favicon_media_id: '6' }));
    mediaMock.getMediaAsset.mockImplementation(async (id: string) => ({ id, status: 'active', original_url: `https://cdn.test/${id}.png` }));
    const { container, unmount } = render(tree());
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('Client A|#ff0000|https://cdn.test/5.png|ready'));
    expect(container.querySelector<HTMLElement>('[data-brand-workspace]')!.style.getPropertyValue('--brand-primary')).toBe('#ff0000');
    expect(document.title).toContain('Client A');
    expect(document.head.querySelector('link[data-brand-favicon]')?.getAttribute('href')).toBe('https://cdn.test/5.png');
    unmount();
    expect(document.title).toBe('Original');
    expect(document.head.querySelector('link[data-brand-favicon]')).toBeNull();
  });

  it('uses neutral branding (verified workspace name) when settings are missing or fail', async () => {
    settingsMock.getClientSettings.mockRejectedValue(new Error('boom'));
    render(tree());
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('Client A|#1f2937|nologo|ready'));
  });

  it('A to B: never shows A branding after the switch and ignores a late A response', async () => {
    const late = deferred<unknown>();
    settingsMock.getClientSettings.mockReturnValueOnce(late.promise).mockResolvedValueOnce(settings({ client_display_name: 'Acme B', primary_theme_colour: '#00ff00' }));
    const { rerender } = render(tree());
    expect(screen.getByTestId('probe')).toHaveTextContent('Client A|#1f2937|nologo|loading');

    state.workspace = { id: B, name: 'Client B' };
    rerender(tree());
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('Client B|#00ff00|nologo|ready'));

    await act(async () => { late.resolve(settings({ client_display_name: 'Acme A', primary_theme_colour: '#ff0000' })); await Promise.resolve(); });
    expect(screen.getByTestId('probe')).toHaveTextContent('Client B|#00ff00');
    expect(screen.getByTestId('probe')).not.toHaveTextContent('Acme A');
  });

  it('is neutral Invictus branding outside a workspace', () => {
    state.workspace = null;
    render(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent(/\|#1f2937\|nologo\|ready/);
    expect(settingsMock.getClientSettings).not.toHaveBeenCalled();
  });
});

describe('public brand frame', () => {
  afterEach(cleanup);
  const pub = (over: Record<string, unknown>) => ({ client_display_name: 'P', logo_url: null, favicon_url: null, primary_theme_colour: '#123456', secondary_theme_colour: '#654321', appearance: 'light', blog_display_title: 'Blog P', blog_description: null, website_url: 'https://p.test', public_contact_information: null, ...over });

  it('brands from the public settings API for the explicit client id and rejects a stale response', async () => {
    const late = deferred<unknown>();
    publicMock.getPublicClientSettings.mockReturnValueOnce(late.promise).mockResolvedValueOnce(pub({ blog_display_title: 'Blog B', logo_url: 'https://cdn.test/b.png' }));
    const { rerender } = render(<PublicBrandFrame clientPublicId={A}><p>content</p></PublicBrandFrame>);
    rerender(<PublicBrandFrame clientPublicId={B}><p>content</p></PublicBrandFrame>);
    await screen.findByText('Blog B');
    expect(publicMock.getPublicClientSettings).toHaveBeenNthCalledWith(1, A);
    expect(publicMock.getPublicClientSettings).toHaveBeenNthCalledWith(2, B);
    await act(async () => { late.resolve(pub({ blog_display_title: 'Blog A' })); await Promise.resolve(); });
    expect(screen.queryByText('Blog A')).toBeNull();
    expect(screen.getByAltText('Blog B logo')).toHaveAttribute('src', 'https://cdn.test/b.png');
    expect(screen.getByRole('link', { name: 'Blog B' })).toHaveAttribute('href', 'https://p.test/');
  });

  it('stays neutral when public settings fail', async () => {
    publicMock.getPublicClientSettings.mockRejectedValue(new Error('404'));
    const { container } = render(<PublicBrandFrame clientPublicId={A}><p>content</p></PublicBrandFrame>);
    await waitFor(() => expect(publicMock.getPublicClientSettings).toHaveBeenCalled());
    expect(screen.getByText('content')).toBeInTheDocument();
    expect(container.querySelector('header')).toBeNull();
  });
});
