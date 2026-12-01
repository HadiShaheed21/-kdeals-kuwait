import { getAdminAuthorization } from '@/lib/supabase/admin-auth';
import { createClient } from '@/lib/supabase/server';

export async function GET(_request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://ncjtivoghlbbqlkfxrzs.supabase.co' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assetId)) return new Response(null, { status: 404 });
  const auth = await getAdminAuthorization();
  if (auth.status !== 'authorized' || auth.role !== 'owner') return new Response(null, { status: 404 });
  const client = await createClient();
  const { data: asset, error } = await client.from('media_assets').select('storage_bucket,storage_path,mime_type,kind').eq('id', assetId).maybeSingle();
  if (error || !asset || asset.kind !== 'image' || !['product-images', 'site-banners'].includes(asset.storage_bucket)) return new Response(null, { status: 404 });
  const { data, error: storageError } = await client.storage.from(asset.storage_bucket).download(asset.storage_path);
  if (storageError || !data) return new Response(null, { status: 404 });
  return new Response(data, { headers: { 'Content-Type': asset.mime_type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
