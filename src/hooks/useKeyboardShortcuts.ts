import { useEffect } from 'react';

interface ShortcutHandlers {
  onReset: () => void;
  onClose: () => void;
}

/**
 * Global keyboard shortcuts:
 *   R -> Reset the board
 *   Q -> Close the app
 *
 * Add/remove rod, undo/redo, and mute all now live as buttons in the
 * settings panel (see SettingsPanel.tsx) instead of keyboard-only, so they
 * don't need shortcuts here too.
 *
 * Ignored while the user is typing into a text field (none exist today,
 * but this keeps the hook safe if one is ever added).
 */
export function useKeyboardShortcuts({ onReset, onClose }: ShortcutHandlers) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (typing) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.key.toLowerCase()) {
        case 'r':
          onReset();
          break;
        case 'q':
          onClose();
          break;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onReset, onClose]);
}
