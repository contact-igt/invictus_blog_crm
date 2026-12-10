'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { useBranding } from '@/components/branding/branding-provider';
import { BrandLogoPicker } from '@/components/branding/brand-logo-picker';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/contexts/toast-context';
import { ApiClientError } from '@/services/api-client';
import { getClientSettings, updateClientSettings, type ClientSettings, type SettingsPatch } from '@/services/settings.service';
import { isHexColour, NEUTRAL_BRANDING } from '@/lib/branding';
import { getSafeApiErrorMessage } from '@/utils/api-error';

/** Form state is all strings; empty string means "not set" (sent as null to clear). */
interface FormState {
  logo_media_id: string; primary_theme_colour: string; secondary_theme_colour: string; website_url: string;
}

const toForm = (s: ClientSettings): FormState => ({
  logo_media_id: s.logo_media_id ?? '', primary_theme_colour: s.primary_theme_colour ?? '', secondary_theme_colour: s.secondary_theme_colour ?? '', website_url: s.website_url ?? ''
});

const blank = (v: string) => (v.trim() === '' ? null : v.trim());

/** Only changed settings are sent; the client is never part of the body (it comes from the verified workspace). */
function buildSettingsPatch(saved: FormState, next: FormState): SettingsPatch {
  const patch: Record<string, unknown> = {};
  const simple = ['logo_media_id', 'primary_theme_colour', 'secondary_theme_colour', 'website_url'] as const;
  for (const key of simple) if (saved[key] !== next[key]) patch[key] = blank(next[key]);
  return patch as SettingsPatch;
}

function ColourField({ label, value, onChange, error, disabled, fallback }: { label: string; value: string; onChange: (v: string) => void; error?: string; disabled: boolean; fallback: string }) {
  return (
    <div className="flex items-end gap-3">
      <div className="flex-1"><Input label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={fallback} error={error} disabled={disabled} maxLength={7} helperText="Leave empty to use the neutral default." /></div>
      <input type="color" aria-label={`${label} picker`} value={isHexColour(value) ? value : fallback} onChange={(e) => onChange(e.target.value)} disabled={disabled} className="mb-6 h-10 w-12 cursor-pointer rounded-lg border border-slate-300 bg-white p-1 disabled:cursor-not-allowed" />
    </div>
  );
}

export default function SettingsPage() {
  const { hasCapability, workspaceContext } = useAuth();
  const { reload } = useBranding();
  const { showToast } = useToast();
  const canManage = hasCapability('settings:manage');
  const workspaceId = workspaceContext?.client.public_id ?? null;
  // Keep the loaded settings together with the workspace they were read for; never render another workspace's values.
  const [state, setState] = useState<{ workspaceId: string; saved: FormState; form: FormState } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!workspaceId) return undefined;
    let current = true;
    const controller = new AbortController();
    setState(null);
    setLoadError('');
    getClientSettings({ signal: controller.signal })
      .then(({ settings }) => { if (current) { const form = toForm(settings); setState({ workspaceId, saved: form, form }); } })
      .catch((err) => { if (current && !(err instanceof ApiClientError && err.data?.code === 'WORKSPACE_CHANGED')) setLoadError(getSafeApiErrorMessage(err)); });
    return () => { current = false; controller.abort(); };
  }, [workspaceId]);

  const active = state && state.workspaceId === workspaceId ? state : null;
  const patch = useMemo(() => (active ? buildSettingsPatch(active.saved, active.form) : {}), [active]);
  const dirty = Object.keys(patch).length > 0;
  const set = useCallback((key: keyof FormState, value: string) => setState((prev) => (prev ? { ...prev, form: { ...prev.form, [key]: value } } : prev)), []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!active || !canManage || !dirty || saving) return;
    const errors: Record<string, string> = {};
    for (const key of ['primary_theme_colour', 'secondary_theme_colour'] as const) {
      if (active.form[key].trim() && !isHexColour(active.form[key].trim())) errors[key] = 'Use a 6-digit hex colour such as #1f2937';
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    setSaving(true);
    const startedFor = workspaceId;
    try {
      const result = await updateClientSettings(patch);
      if (startedFor !== workspaceId) return;
      const form = toForm(result.settings);
      setState({ workspaceId: startedFor!, saved: form, form });
      showToast({ type: 'success', message: 'Settings saved.' });
      await reload();
    } catch (err) {
      if (err instanceof ApiClientError && err.errors.length) {
        setFieldErrors(Object.fromEntries(err.errors.filter((e) => e.field).map((e) => [e.field!, e.message])));
      }
      showToast({ type: 'error', message: getSafeApiErrorMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  if (loadError) return <Alert variant="error" title="Settings could not be loaded">{loadError}</Alert>;
  if (!active) return <p className="text-sm text-slate-500" role="status">Loading settings...</p>;
  const f = active.form;
  const ro = !canManage;

  return (
    <form onSubmit={save} noValidate>
      <PageHeader title="Settings" description="Company and branding settings for this workspace." action={canManage ? <Button type="submit" isLoading={saving} disabled={!dirty || saving}>Save changes</Button> : undefined} />
      {ro && <Alert variant="info" className="mb-4">You have read-only access to these settings. Only Client Admins can change them.</Alert>}
      <fieldset disabled={ro || saving} className="space-y-6">
        <Card className="space-y-4 p-6">
          <h2 className="text-base font-bold text-slate-900">General</h2>
          <Input label="Company name" value={workspaceContext?.client.name ?? ''} readOnly />
          <Input label="Website URL" value={f.website_url} onChange={(e) => set('website_url', e.target.value)} placeholder="https://example.com" error={fieldErrors.website_url} helperText="Used for newsletter and public links. No query string or fragment." />
        </Card>

        <Card className="space-y-4 p-6">
          <h2 className="text-base font-bold text-slate-900">Branding</h2>
          <div className="grid gap-6 sm:grid-cols-2">
            <BrandLogoPicker key={`logo-${workspaceId}`} value={f.logo_media_id || null} onChange={(id) => set('logo_media_id', id ?? '')} disabled={ro || saving} canUpload={hasCapability('media:upload')} error={fieldErrors.logo_media_id} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <ColourField label="Primary colour" value={f.primary_theme_colour} onChange={(v) => set('primary_theme_colour', v)} error={fieldErrors.primary_theme_colour} disabled={ro} fallback={NEUTRAL_BRANDING.primary} />
            <ColourField label="Secondary colour (optional)" value={f.secondary_theme_colour} onChange={(v) => set('secondary_theme_colour', v)} error={fieldErrors.secondary_theme_colour} disabled={ro} fallback={NEUTRAL_BRANDING.secondary} />
          </div>
        </Card>
      </fieldset>
    </form>
  );
}
