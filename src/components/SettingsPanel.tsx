import { useEffect, useRef, useState } from 'react'
import type { AbacusColors } from './AbacusCanvas'
import type { AnnotationMode } from './AnnotationLayer'

// input[type="color"] only accepts strict #rrggbb — the default rod color
// is an rgba() (for its translucency), so this converts whatever's stored
// into something the native picker can actually display. Purely a display
// helper for this panel; never touches AbacusCanvas's own color values.
function toHexColor(css: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(css)) return css
  const m = css.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
  if (m) {
    const hex = (n: string) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0')
    return `#${hex(m[1])}${hex(m[2])}${hex(m[3])}`
  }
  return '#000000'
}

interface SettingsPanelProps {
  rodCount: number
  minRods: number
  maxRods: number
  onAddRod: () => void
  onRemoveRod: () => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  muted: boolean
  onToggleMute: () => void
  // Whether a custom background image is currently set (window is
  // transparent by default — see App.tsx).
  hasBackground: boolean
  onBackgroundChange: (dataUrl: string | null) => void
  // Custom frame/rod/bead colors — see AbacusColors/DEFAULT_ABACUS_COLORS
  // in AbacusCanvas.tsx.
  colors: AbacusColors
  onColorsChange: (next: AbacusColors) => void
  onColorsReset: () => void
  // Pencil/text annotation tools (see AnnotationLayer.tsx) — 'none' means
  // neither is active and clicks pass through to the abacus underneath.
  annotationMode: AnnotationMode
  onSetAnnotationMode: (mode: AnnotationMode) => void
  annotationColor: string
  onAnnotationColorChange: (color: string) => void
  onClearAnnotations: () => void
  onMinimize: () => void
  onClose: () => void
}

// Small dependency-free icon set — no icon library is installed, so every
// glyph here is a hand-rolled inline SVG kept to the same 16x16 viewBox.
function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M8 2v12M2 8h12" />
    </svg>
  )
}
function MinusIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M2 8h12" />
    </svg>
  )
}
function UndoIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 4.5v3.5h3.5" />
      <path d="M4.3 8A5 5 0 1 1 5 11.5" />
    </svg>
  )
}
function RedoIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 4.5v3.5H8.5" />
      <path d="M11.7 8A5 5 0 1 0 11 11.5" />
    </svg>
  )
}
function MuteIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.8 6.2h2.4L7.6 3v10L4.2 9.8H1.8z" fill="currentColor" stroke="none" />
      {muted
        ? <path d="M10.5 6 14 9.5M14 6l-3.5 3.5" />
        : <path d="M10.3 5.3a4 4 0 0 1 0 5.4M12.3 3.3a7 7 0 0 1 0 9.4" />}
    </svg>
  )
}
function ImageOffIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
      <circle cx="5.3" cy="6.2" r="1.1" fill="currentColor" stroke="none" />
      <path d="M2 12.2 6 8l2.6 2.6L11.5 7.5 14 10.2" />
      <path d="M1.5 1.5l13 13" />
    </svg>
  )
}
function ImageIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
      <circle cx="5.3" cy="6.2" r="1.1" fill="currentColor" stroke="none" />
      <path d="M2 12.2 6 8l2.6 2.6L11.5 7.5 14 10.2" />
    </svg>
  )
}
function GearIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="2.3" />
      <path d="M8 1.8v1.6M8 12.6v1.6M14.2 8h-1.6M3.4 8H1.8M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1M12.2 12.2l-1.1-1.1M4.9 4.9 3.8 3.8" />
    </svg>
  )
}
function MinimizeIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M3 12.5h10" />
    </svg>
  )
}
function CloseIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M3 3l10 10M13 3 3 13" />
    </svg>
  )
}
function ResetIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.3 8A5.3 5.3 0 1 1 11.7 4.1" />
      <path d="M13.3 2.3V6h-3.6" />
    </svg>
  )
}
function PencilIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.6 2.4 13.6 5.4 5.3 13.7 1.9 14.1 2.3 10.7Z" />
      <path d="M9.1 3.9 12.1 6.9" />
    </svg>
  )
}
function TextIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3.5h10M8 3.5v9" />
    </svg>
  )
}
function MoveIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 1.5v13M1.5 8h13" />
      <path d="M8 1.5 5.8 3.7M8 1.5l2.2 2.2M8 14.5l-2.2-2.2M8 14.5l2.2-2.2" />
      <path d="M1.5 8l2.2-2.2M1.5 8l2.2 2.2M14.5 8l-2.2-2.2M14.5 8l-2.2 2.2" />
    </svg>
  )
}
function EraserIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.5 2.5 14 6l-7 7H4L1.5 10.5Z" />
      <path d="M4 13h10" />
    </svg>
  )
}

export default function SettingsPanel({
  rodCount, minRods, maxRods, onAddRod, onRemoveRod,
  canUndo, canRedo, onUndo, onRedo,
  muted, onToggleMute,
  hasBackground, onBackgroundChange,
  colors, onColorsChange, onColorsReset,
  annotationMode, onSetAnnotationMode, annotationColor, onAnnotationColorChange, onClearAnnotations,
  onMinimize, onClose,
}: SettingsPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  // Close the popover on an outside click or Escape — it floats above the
  // canvas rather than living in the layout, so there's no natural "blur"
  // to hook into.
  useEffect(() => {
    if (!open) return
    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false)
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // reset so picking the same file again still fires onChange
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') onBackgroundChange(reader.result)
    }
    reader.readAsDataURL(file)
  }

  return (
    // Floats as an absolute-positioned overlay anchored to the window's own
    // top-right corner (see .corner-toolbar in App.css) instead of being
    // docked in the flex layout beside the canvas — its position is fixed
    // relative to the WINDOW, not derived from content width, so it can
    // never be pushed off-screen or clipped by a resize at any rod count or
    // scale factor, unlike the old docked panel.
    <div className="corner-toolbar" ref={containerRef}>
      <button
        type="button"
        className="settings-btn"
        title="Settings"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <GearIcon />
      </button>
      <button
        type="button"
        className={`settings-btn${annotationMode === 'pencil' ? ' settings-btn--active' : ''}`}
        title="Pencil — draw anywhere on the window"
        aria-pressed={annotationMode === 'pencil'}
        onClick={() => onSetAnnotationMode(annotationMode === 'pencil' ? 'none' : 'pencil')}
      >
        <PencilIcon />
      </button>
      <button
        type="button"
        className={`settings-btn${annotationMode === 'text' ? ' settings-btn--active' : ''}`}
        title="Text box — click anywhere to write a question or note"
        aria-pressed={annotationMode === 'text'}
        onClick={() => onSetAnnotationMode(annotationMode === 'text' ? 'none' : 'text')}
      >
        <TextIcon />
      </button>
      <button
        type="button"
        className={`settings-btn${annotationMode === 'move' ? ' settings-btn--active' : ''}`}
        title="Move — drag an existing pencil line to reposition it"
        aria-pressed={annotationMode === 'move'}
        onClick={() => onSetAnnotationMode(annotationMode === 'move' ? 'none' : 'move')}
      >
        <MoveIcon />
      </button>
      <button type="button" className="settings-btn" title="Minimize" onClick={onMinimize}>
        <MinimizeIcon />
      </button>
      <button type="button" className="settings-btn settings-btn--close" title="Close" onClick={onClose}>
        <CloseIcon />
      </button>

      {open && (
        <div className="settings-popover">
          <div className="settings-row">
            <button type="button" className="settings-btn" title="Remove rod" disabled={rodCount <= minRods} onClick={onRemoveRod}>
              <MinusIcon />
            </button>
            <div className="settings-count" title="Rod count">{rodCount}</div>
            <button type="button" className="settings-btn" title="Add rod" disabled={rodCount >= maxRods} onClick={onAddRod}>
              <PlusIcon />
            </button>
          </div>
          <div className="settings-row">
            <button type="button" className="settings-btn" title="Undo" disabled={!canUndo} onClick={onUndo}>
              <UndoIcon />
            </button>
            <button type="button" className="settings-btn" title="Redo" disabled={!canRedo} onClick={onRedo}>
              <RedoIcon />
            </button>
            <button type="button" className="settings-btn" title={muted ? 'Unmute' : 'Mute'} onClick={onToggleMute}>
              <MuteIcon muted={muted} />
            </button>
          </div>
          <div className="settings-row">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <button
              type="button"
              className="settings-btn"
              title={hasBackground ? 'Change background image' : 'Set background image'}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageIcon />
            </button>
            {hasBackground && (
              <button
                type="button"
                className="settings-btn"
                title="Remove background image"
                onClick={() => onBackgroundChange(null)}
              >
                <ImageOffIcon />
              </button>
            )}
          </div>
          <div className="settings-row">
            <label className="color-swatch" title="Frame color">
              <input
                type="color"
                value={toHexColor(colors.frame)}
                onChange={(e) => onColorsChange({ ...colors, frame: e.target.value })}
              />
            </label>
            <label className="color-swatch" title="Rod color">
              <input
                type="color"
                value={toHexColor(colors.rod)}
                onChange={(e) => onColorsChange({ ...colors, rod: e.target.value })}
              />
            </label>
            <label className="color-swatch" title="Bead color">
              <input
                type="color"
                value={toHexColor(colors.beadIdle)}
                onChange={(e) => onColorsChange({ ...colors, beadIdle: e.target.value })}
              />
            </label>
            <label className="color-swatch" title="Active bead color">
              <input
                type="color"
                value={toHexColor(colors.beadActive)}
                onChange={(e) => onColorsChange({ ...colors, beadActive: e.target.value })}
              />
            </label>
            <button type="button" className="settings-btn" title="Reset colors" onClick={onColorsReset}>
              <ResetIcon />
            </button>
          </div>
          <div className="settings-row">
            <label className="color-swatch" title="Pencil / text color">
              <input
                type="color"
                value={toHexColor(annotationColor)}
                onChange={(e) => onAnnotationColorChange(e.target.value)}
              />
            </label>
            <button type="button" className="settings-btn" title="Clear annotations" onClick={onClearAnnotations}>
              <EraserIcon />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
