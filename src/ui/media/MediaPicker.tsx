'use client';

import { ImagePlus, Search, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { getRemoteCmsMode, getRemoteMediaPreview, listRemoteMedia, uploadRemoteMedia } from '@/app/admin/cms-actions';
import { listMedia, saveMedia, type MediaRecord } from '@/lib/media-repository';
import { ManagedImage } from '@/ui/media/ManagedImage';

type RemoteMedia = { id: string; original_filename: string; alt_text: string };
type Purpose = 'product' | 'category' | 'banner' | 'document';
type Props = { onSelect: (media: MediaRecord) => void; onRemoteSelect?: (assetId: string) => void | Promise<void>; alt?: string; label?: string; purpose?: Purpose };

function friendlyError(reason: unknown, fallback: string) {
  const message = reason instanceof Error ? reason.message : '';
  // RSC digests must stay server-side; the admin needs a useful recovery step.
  return /minified react error|server components render|digest/i.test(message) ? fallback : message || fallback;
}

export function MediaPicker({ onSelect, onRemoteSelect, alt = '', label = 'Choose image', purpose = 'product' }: Props) {
  const isDocument = purpose === 'document';
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [remote, setRemote] = useState(false);
  const [local, setLocal] = useState<MediaRecord[]>([]);
  const [items, setItems] = useState<RemoteMedia[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setReady(false); setError('');
    try {
      const enabled = await getRemoteCmsMode();
      setRemote(enabled);
      if (!enabled) {
        const media = await listMedia();
        setLocal(media.filter((item) => isDocument ? item.type === 'application/pdf' : item.type.startsWith('image/')));
        setItems([]); setUrls({}); setReady(true); return;
      }
      const rows = await listRemoteMedia(isDocument ? 'document' : 'image') as RemoteMedia[];
      setItems(rows);
      if (isDocument) setUrls({});
      else {
        // One expired/missing private object must not make the entire library unusable.
        const previews = await Promise.allSettled(rows.map(async (item) => [item.id, await getRemoteMediaPreview(item.id)] as const));
        setUrls(Object.fromEntries(previews.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])));
      }
      setReady(true);
    } catch (reason) {
      setError(friendlyError(reason, 'The media library could not be loaded. Refresh the page and try again.'));
    }
  }, [isDocument]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [open, refresh]);

  const upload = async (file?: File) => {
    if (!file || !ready) return;
    setBusy(true); setError('');
    try {
      if (remote) {
        const form = new FormData(); form.set('file', file); form.set('purpose', purpose); form.set('alt', alt);
        setSelected((await uploadRemoteMedia(form)).assetId);
      } else setSelected((await saveMedia(file, alt)).id);
      await refresh();
    } catch (reason) {
      setError(friendlyError(reason, 'The file could not be uploaded. Check its type and size, then try again.'));
    } finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      if (remote) await onRemoteSelect?.(selected);
      else { const media = local.find((item) => item.id === selected); if (media) onSelect(media); }
      setOpen(false);
    } catch (reason) {
      setError(friendlyError(reason, 'The selected media could not be attached. Refresh the product and try again.'));
    } finally { setBusy(false); }
  };

  const picked = remote ? items.filter((item) => item.original_filename.toLowerCase().includes(query.toLowerCase())) : local.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()));
  return <><button type="button" onClick={() => { setSelected(undefined); setQuery(''); setOpen(true); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-3 text-sm font-bold text-purple-700"><ImagePlus className="h-4 w-4" />{label}</button>{open && <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] flex items-end bg-slate-950/45 p-3 sm:items-center sm:justify-center"><section className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-2xl bg-white p-4 shadow-2xl"><header className="flex items-center justify-between"><div><h2 className="text-lg font-extrabold">Media library</h2><p className="text-xs text-slate-500">Choose or upload private {isDocument ? 'documents' : 'images'} for this item.</p></div><button type="button" onClick={() => setOpen(false)} aria-label="Close"><X /></button></header><label className="mt-4 block rounded-xl border-2 border-dashed border-purple-200 p-4 text-center"><Upload className="mx-auto h-5 w-5" /><span className="mt-2 block text-sm font-bold">{busy ? 'Working…' : isDocument ? 'Upload PDF' : 'Upload JPG, PNG, or WebP'}</span><input type="file" accept={isDocument ? 'application/pdf' : 'image/jpeg,image/png,image/webp'} className="sr-only" disabled={busy || !ready} onChange={(event: ChangeEvent<HTMLInputElement>) => { void upload(event.target.files?.[0]); event.target.value = ''; }} /></label>{error && <p role="alert" className="mt-3 text-sm font-semibold text-red-700">{error}</p>}<label className="relative mt-4 block"><Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search filename" className="h-11 w-full rounded-xl border border-slate-200 ps-9" /></label><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">{remote ? (picked as RemoteMedia[]).map((item) => <button key={item.id} type="button" onClick={() => setSelected(item.id)} className={`overflow-hidden rounded-xl border p-2 text-start ${selected === item.id ? 'border-purple-600 ring-2 ring-purple-200' : 'border-slate-200'}`}><div className="relative aspect-square">{!isDocument && urls[item.id] && <ManagedImage src={urls[item.id]} alt={item.alt_text || item.original_filename} fill className="object-contain" />}</div><span className="block truncate text-xs font-bold">{item.original_filename}</span></button>) : (picked as MediaRecord[]).map((item) => <button key={item.id} type="button" onClick={() => setSelected(item.id)} className={`overflow-hidden rounded-xl border p-2 text-start ${selected === item.id ? 'border-purple-600 ring-2 ring-purple-200' : 'border-slate-200'}`}><div className="relative aspect-square">{!isDocument && <ManagedImage src={`media:${item.id}`} alt={item.alt || item.name} fill className="object-contain" />}</div><span className="block truncate text-xs font-bold">{item.name}</span></button>)}</div><footer className="mt-5 flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button type="button" disabled={busy || !ready || !selected || (remote && !onRemoteSelect)} onClick={() => void confirm()} className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Attach selection</button></footer></section></div>}</>;
}
