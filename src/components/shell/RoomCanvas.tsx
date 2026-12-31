import { ViewTransition, type ReactNode } from 'react';

/**
 * Wraps each workspace route canvas in React 19.3 <ViewTransition> using unique auto names
 * so every room navigation runs both smooth outgoing (.room-exit) and incoming (.room-enter)
 * motion at z-index 9..10 above PixelSceneryHost (z-index 1) while DeskLedge, TopUtilityStrip, and Mochi stay pinned.
 */
export function RoomCanvas({ children }: { children: ReactNode }) {
  return (
    <ViewTransition
      enter="room-enter"
      exit="room-exit"
      default="none"
    >
      <div className="view-canvas">{children}</div>
    </ViewTransition>
  );
}
