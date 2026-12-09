import Image, { type ImageProps } from 'next/image';

export const BEFORE_AFTER_SIZES = '(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 384px';

// next.config images.remotePatterns only allows this project's Supabase public storage; the admin
// can also type arbitrary URLs, which next/image would reject ("hostname not configured") and crash.
function isOptimizable(src: string) {
  if (src.startsWith('/') && !src.startsWith('//')) return true;
  try {
    const u = new URL(src);
    return (
      u.protocol === 'https:' &&
      u.hostname === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').hostname &&
      u.pathname.startsWith('/storage/v1/object/public/')
    );
  } catch {
    return false;
  }
}

export function BeforeAfterImage(props: ImageProps & { src: string }) {
  // eslint-disable-next-line jsx-a11y/alt-text -- alt comes through props
  return <Image {...props} unoptimized={!isOptimizable(props.src)} />;
}
