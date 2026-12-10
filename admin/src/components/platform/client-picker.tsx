'use client';

import { Select } from '@/components/ui/select';
import { platformApi } from '@/services/platform.service';
import { LoadError } from './platform-ui';
import { useLoad } from './use-platform-data';

/** Active clients from the platform API (never a hardcoded list). */
export function ClientPicker({ id, label, value, onChange, excludeIds = [] }: Readonly<{ id: string; label: string; value: string; onChange: (publicId: string) => void; excludeIds?: readonly string[] }>) {
  const { data, error, loading, reload } = useLoad((signal) => platformApi.listClients({ status: 'active', limit: 100 }, { signal }), []);
  if (error) return <LoadError error={error} onRetry={reload} />;
  const options = [{ label: loading ? 'Loading clients…' : 'None', value: '' }, ...(data?.clients ?? []).filter((client) => !excludeIds.includes(client.public_id)).map((client) => ({ label: client.client_name, value: client.public_id }))];
  return <Select id={id} label={label} value={value} onChange={(event) => onChange(event.target.value)} options={options} disabled={loading} />;
}
