
'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import {
  getMedia,
  mediaIdFromRef,
} from '@/lib/media-repository';

interface ManagedImageProps {
  src: string;
  alt: string;
  fill?: boolean;
  className?: string;
  sizes?: string;
}

export function ManagedImage({
  src,
  alt,
  fill = false,
  className,
  sizes,
}: ManagedImageProps) {
  const [loaded, setLoaded] = useState<{ ref: string; url: string | null } | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  // Check whether this is a browser-local media reference.
  const ref = mediaIdFromRef(src);

  // Load browser-local images from IndexedDB.
  useEffect(() => {
    if (!ref) return;

    let active = true;
    let objectUrl = '';

    getMedia(ref)
      .then((media) => {
        if (!active) return;

        objectUrl = media
          ? URL.createObjectURL(media.blob)
          : '';

        setLoaded({ ref, url: objectUrl || null });
      })
      .catch(() => {
        if (active) setLoaded({ ref, url: null });
      });

    return () => {
      active = false;

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [ref]);

  const resolvedUrl = ref ? (loaded?.ref === ref ? loaded.url : null) : src;
  const fallback = '/images/product-hub.svg';
  const imageUrl = !resolvedUrl || failedUrl === resolvedUrl ? fallback : resolvedUrl;

  // Private Supabase media endpoints and signed URLs
  // should bypass Next.js image optimization.
  const isPrivateMedia =
    imageUrl.startsWith('/api/media/') ||
    imageUrl.startsWith('blob:') ||
    imageUrl.includes('/storage/v1/object/sign/');

  // Preserve the browser-visible URL for private
  // signed images without generating a Next.js
  // image optimization URL.
  return (
    <Image
      src={imageUrl}
      alt={alt}
      fill={fill}
      sizes={sizes}
      unoptimized={isPrivateMedia}
      className={className}
      onError={() => setFailedUrl(imageUrl)}
    />
  );
}

interface ManagedDownloadProps {
  mediaId: string;
  label: string;
}

export function ManagedDownload({
  mediaId,
  label,
}: ManagedDownloadProps) {
  const [url, setUrl] = useState<string | null>(null);

  const remoteUrl = mediaId.startsWith('/api/media/')
    ? mediaId
    : null;

  useEffect(() => {
    if (remoteUrl) return;

    let active = true;
    let objectUrl = '';

    getMedia(mediaId)
      .then((media) => {
        if (!active || !media) return;

        objectUrl = URL.createObjectURL(media.blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setUrl(null);
      });

    return () => {
      active = false;

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [mediaId, remoteUrl]);

  if (remoteUrl) {
    return (
      <a
        href={remoteUrl}
        className="inline-flex min-h-10 items-center rounded-lg border border-purple-200 bg-purple-50 px-3 text-sm font-bold text-purple-700 hover:bg-purple-100"
      >
        {label}
      </a>
    );
  }

  if (url) {
    return (
      <a
        href={url}
        download={label}
        className="inline-flex min-h-10 items-center rounded-lg border border-purple-200 bg-purple-50 px-3 text-sm font-bold text-purple-700 hover:bg-purple-100"
      >
        {label}
      </a>
    );
  }

  return (
    <span className="text-sm text-slate-500">
      {label} unavailable in this browser
    </span>
  );
}
