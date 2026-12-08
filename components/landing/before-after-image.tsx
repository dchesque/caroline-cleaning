import Image, { type ImageProps } from 'next/image';

export const BEFORE_AFTER_SIZES = '(max-width: 768px) 100vw, 50vw';

// next.config images.remotePatterns only allows https://**.supabase.co; the admin can also
// type arbitrary URLs, which next/image would reject ("hostname not configured") and crash.
function isOptimizable(src: string) {
  if (src.startsWith('/') && !src.startsWith('//')) return true;
  try {
    const u = new URL(src);
    return u.protocol === 'https:' && u.hostname.endsWith('.supabase.co');
  } catch {
    return false;
  }
}

export function BeforeAfterImage(props: ImageProps & { src: string }) {
  // eslint-disable-next-line jsx-a11y/alt-text -- alt comes through props
  return <Image {...props} unoptimized={!isOptimizable(props.src)} />;
}
