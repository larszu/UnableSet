/**
 * Playhead position that keeps moving between transport updates.
 *
 * AbletonOSC reports the position only about every 100 ms, so a counter fed
 * straight from those updates stutters and trails behind the music. While
 * playing, this extrapolates from the last update with the current tempo
 * (re-rendering once per animation frame). After a short gap without updates
 * it stops extrapolating rather than running away.
 */

import { useEffect, useState } from 'react';
import { useAppStore } from '../store.js';

/** Never extrapolate further than this past the last update. */
const MAX_EXTRAPOLATION_MS = 400;

export function useLivePosition(): number {
  const transport = useAppStore((s) => s.transport);
  const transportAt = useAppStore((s) => s.transportAt);
  const [now, setNow] = useState(() => performance.now());

  useEffect(() => {
    if (!transport.isPlaying) return undefined;
    let frame = requestAnimationFrame(function step(time) {
      setNow(time);
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [transport.isPlaying]);

  if (!transport.isPlaying || transport.bpm <= 0) return transport.positionBeats;
  const elapsedMs = Math.min(MAX_EXTRAPOLATION_MS, Math.max(0, now - transportAt));
  return transport.positionBeats + (elapsedMs / 1000) * (transport.bpm / 60);
}
