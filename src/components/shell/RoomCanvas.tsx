import { ViewTransition, type ReactNode } from 'react';

/**
 * Wraps each workspace route canvas in React 19.3 <ViewTransition> so room switches
 * crossfade (60ms exit / 150ms snappy enter) while DeskLedge, TopUtilityStrip, and Mochi stay pinned.
 */
export function RoomCanvas({ children }: { children: ReactNode }) {
  return (
    <ViewTransition
      name="room-canvas"
      enter="room-enter"
      exit="room-exit"
      default="none"
    >
      <div className="view-canvas">{children}</div>
    </ViewTransition>
  );
}
