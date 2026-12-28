import lottie from 'lottie-web/build/player/lottie_light';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Message } from './queries.ts';

/**
 * An animated sticker, such as Discord's own, looping in place. It stands still for a member who
 * asked for less motion, and one that can't be read shows as `fallback`.
 */
export const LottieFile = ({
  file: { url, name },
  fallback,
}: {
  file: Message['attachments'][number];
  fallback: ReactNode;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!box.current) return undefined;

    const moving = !matchMedia('(prefers-reduced-motion: reduce)').matches;

    const animation = lottie.loadAnimation({
      container: box.current,
      renderer: 'svg',
      loop: moving,
      autoplay: moving,
      path: url,
    });

    animation.addEventListener('data_failed', () => setFailed(true));

    return () => animation.destroy();
  }, [url]);

  if (failed) return fallback;

  return (
    <figure aria-label={name.replace(/\.json$/, '')}>
      <div ref={box} className="size-40" />
    </figure>
  );
};
