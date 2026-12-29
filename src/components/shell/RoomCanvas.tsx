import { ViewTransition, type ReactNode } from 'react';

/**
 * Wraps each workspace route canvas in React 19.3 <ViewTransition> so room switches
 * crossfade (110ms exit / 240ms settle enter) while DeskLedge and Mochi stay pinned.
 */
export function RoomCanvas({ children }: { children: ReactNode }) {
  return (
    <ViewTransition
      name="room-canvas"
      enter="room-enter"
      exit="room-exit"
      default="room-canvas"
    >
      <div className="view-canvas">{children}</div>
    </ViewTransition>
  );
}
