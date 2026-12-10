/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { FeaturedMediaPicker } from '@/components/blogs/featured-media-picker';
import { Button } from '@/components/ui/button';
import { getMediaAsset, uploadMediaAsset } from '@/services/media.service';
import type { MediaAsset } from '@/types/media';

export function BrandLogoPicker({ value, onChange, disabled, canUpload, error }: Readonly<{ value: string | null; onChange: (id: string | null) => void; disabled: boolean; canUpload: boolean; error?: string }>) {
  const [resolved, setResolved] = useState<{ id: string; url: string | null; name: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState('');
  const [imageFailed, setImageFailed] = useState(false);
  const [library, setLibrary] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<AbortController | null>(null);

  useEffect(() => () => { uploadRef.current?.abort(); }, []);
  useEffect(() => {
    if (!value || resolved?.id === value) return undefined;
    const controller = new AbortController();
    let current = true;
    setLoading(true); setMessage(''); setImageFailed(false);
    getMediaAsset(value, { signal: controller.signal }).then((asset) => {
      if (!current) return;
      setResolved({ id: value, url: asset.status === 'active' ? asset.original_url : null, name: asset.original_file_name });
      if (asset.status !== 'active' || !asset.original_url) setMessage('The saved logo is unavailable. Choose another image or remove the reference.');
    }).catch(() => { if (current) { setResolved({ id: value, url: null, name: null }); setMessage('The saved logo could not be loaded. Choose another image or remove the reference.'); } }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [value, resolved?.id]);

  function choose(id: string | null, asset: MediaAsset | null) {
    setResolved(asset && id ? { id, url: asset.original_url, name: asset.original_file_name } : null);
    setLoading(false); setMessage(''); setImageFailed(false); setLibrary(false); onChange(id);
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type)) { setMessage('Choose a JPEG, PNG, WebP or AVIF image.'); return; }
    const controller = new AbortController(); uploadRef.current = controller;
    setUploading(true); setMessage('');
    try {
      const form = new FormData(); form.set('file', file); form.set('purpose', 'content');
      const asset = await uploadMediaAsset(form, { signal: controller.signal });
      if (!controller.signal.aborted) choose(asset.id, asset);
    } catch { if (!controller.signal.aborted) setMessage('Logo upload failed. Please try again.'); }
    finally { if (!controller.signal.aborted) setUploading(false); if (uploadRef.current === controller) uploadRef.current = null; }
  }

  const preview = value && resolved?.id === value ? resolved : null;
  return <div className="space-y-3">
    <p className="text-xs font-bold uppercase tracking-[0.1em] text-slate-700">Brand logo</p>
    {value ? <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">Current brand logo</span><span className="text-xs font-semibold text-emerald-700">Uploaded</span></div>
      {loading || !preview ? <p role="status" className="text-sm text-slate-500">Loading logo…</p> : preview.url && !imageFailed ? <img src={preview.url} alt="Current brand logo" className="h-40 w-full object-contain" onError={() => setImageFailed(true)} /> : <p role="status" className="text-sm text-slate-500">Logo preview unavailable.</p>}
      {imageFailed && <p className="text-sm text-rose-700" role="alert">The logo image could not be displayed.</p>}
      {preview?.name && <p className="truncate text-xs text-slate-500">{preview.name}</p>}
    </div> : <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">No logo uploaded</p>}
    {!disabled && <div className="flex flex-wrap gap-2">
      {canUpload && <Button type="button" variant="secondary" size="sm" disabled={uploading} onClick={() => inputRef.current?.click()}>{uploading ? 'Uploading…' : value ? 'Change logo' : 'Upload logo'}</Button>}
      <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => setLibrary((open) => !open)}>{value ? 'Choose from media library' : 'Select from media library'}</Button>
      {value && <Button type="button" variant="ghost" size="sm" disabled={uploading} onClick={() => choose(null, null)}>Remove</Button>}
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="sr-only" aria-label="Upload logo file" onChange={upload} disabled={uploading || !canUpload} />
    </div>}
    {(message || error) && <p role="alert" className="text-sm text-rose-700">{error || message}</p>}
    {library && !disabled && <FeaturedMediaPicker value={null} onChange={choose} label="Select logo from media library" hint="Choose an active image" initiallyOpen />}
  </div>;
}
