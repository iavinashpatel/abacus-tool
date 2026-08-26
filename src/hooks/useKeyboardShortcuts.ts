import { useEffect } from 'react';

interface ShortcutHandlers {
  onReset: () => void;
  onClose: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

/**
 * Global keyboard shortcuts:
 *   R          -> Reset the board
 *   Q          -> Close the app
 *   Ctrl/Cmd+Z -> Undo
 *   Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z -> Redo
 *
 * Add/remove rod and mute still only live as buttons in the settings panel
 * (see SettingsPanel.tsx) — only undo/redo get the extra keyboard shortcut,
 * since Ctrl+Z/Ctrl+Y are the standard, muscle-memory bindings for it.
 *
 * Ignored while the user is typing into a text field — real ones exist now
 * (the annotation text boxes in AnnotationLayer.tsx), so R/Q staying
 * harmless while typing already mattered; Ctrl+Z while typing is left to
 * the textarea's own native undo instead of being hijacked here.
 */
export function useKeyboardShortcuts({ onReset, onClose, onUndo, onRedo }: ShortcutHandlers) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (typing) return;

      const mod = e.metaKey || e.ctrlKey;
      if (mod) {
        switch (e.key.toLowerCase()) {
          case 'z':
            e.preventDefault();
            if (e.shiftKey) onRedo();
            else onUndo();
            break;
          case 'y':
            e.preventDefault();
            onRedo();
            break;
        }
        return;
      }
      if (e.altKey) return;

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
  }, [onReset, onClose, onUndo, onRedo]);
}
