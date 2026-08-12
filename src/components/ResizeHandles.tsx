import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Borderless windows (decorations: false) lose the OS's native resize grips,
 * so we draw our own invisible hit-targets along the edges and corners and
 * hand off to Tauri's native resize-drag on pointer-down. This gives an
 * identical feel to a normal window border.
 */
const EDGES: { className: string; direction: string }[] = [
  { className: 'edge-n', direction: 'North' },
  { className: 'edge-s', direction: 'South' },
  { className: 'edge-e', direction: 'East' },
  { className: 'edge-w', direction: 'West' },
  { className: 'edge-ne', direction: 'NorthEast' },
  { className: 'edge-nw', direction: 'NorthWest' },
  { className: 'edge-se', direction: 'SouthEast' },
  { className: 'edge-sw', direction: 'SouthWest' },
];

export default function ResizeHandles() {
  return (
    <>
      {EDGES.map(({ className, direction }) => (
        <div
          key={className}
          className={`resize-handle ${className}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            void getCurrentWindow().startResizeDragging(direction as never);
          }}
        />
      ))}
    </>
  );
}
