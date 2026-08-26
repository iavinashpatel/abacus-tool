import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

// Annotation tools layered on top of the whole window so a teacher can mark
// up the abacus + background while recording:
//   - 'pencil': freehand strokes on a <canvas>, same click-and-drag model as
//     the bead canvas itself.
//   - 'text': click anywhere to drop an editable text box (for writing out
//     the question being explained), typed into directly, no modal/dialog.
//   - 'move': click-and-drag an already-drawn stroke to reposition it.
//     (Text boxes don't need this mode — they carry their own always-on drag
//     handle, see annotation-note-handle below, since they're separate DOM
//     elements a mode switch isn't needed to target individually.)
// 'none' makes the whole layer pass clicks straight through to whatever's
// underneath (the abacus, the drag strip) — it only intercepts pointer
// events while a tool is actually selected. Existing text boxes are the one
// exception: they stay interactive (editable + draggable) regardless of
// mode — see the explicit pointerEvents:'auto' on annotation-note-wrap.
export type AnnotationMode = 'none' | 'pencil' | 'text' | 'move'

export interface AnnotationLayerHandle {
  /** Wipes every stroke and text box (itself one undoable step). */
  clear: () => void
  /** Undo/redo scoped to annotations only — never touches bead history. */
  undo: () => void
  redo: () => void
}

// Stored as FRACTIONS of the container's current size (0..1), not raw
// pixels — the host window resizes constantly (rod-count changes, manual
// drag-resize; see App.tsx), and this is what makes existing marks scale
// and reflow with it instead of drifting off position or getting clipped,
// the same trick AbacusCanvas's own `scale` factor relies on.
interface Point {
  x: number
  y: number
}
interface Stroke {
  points: Point[]
  color: string
}
interface TextNote {
  id: string
  x: number
  y: number
  text: string
  color: string
}

const STROKE_WIDTH = 3
// How close (in canvas pixels) a click needs to land next to a stroke's
// polyline to grab it in 'move' mode — a bit wider than the visible stroke
// itself (STROKE_WIDTH) so grabbing a thin line doesn't require pixel-
// perfect precision.
const STROKE_HIT_RADIUS = 10

// In-flight drag started from either a stroke (move mode) or a text note's
// own drag handle (any mode) — tracked in a ref rather than state since it
// changes every pointermove and never needs to trigger a render itself
// (the state it drives — stroke points / note x,y — already does that).
type DragState =
  | { type: 'stroke'; index: number; startFrac: Point; originalPoints: Point[] }
  | { type: 'note'; id: string; startFrac: Point; originX: number; originY: number }

// How many past/future snapshots the annotation undo/redo stacks keep
// before dropping the oldest — mirrors AbacusCanvas's own HISTORY_LIMIT.
const HISTORY_LIMIT = 100

// One undo/redo step's worth of annotation state. Deep-copied on every
// push/undo/redo so a later in-place mutation of strokesRef/notes can never
// retroactively corrupt a snapshot already sitting in the history stacks.
interface Snapshot {
  strokes: Stroke[]
  notes: TextNote[]
}
function cloneStrokes(strokes: Stroke[]): Stroke[] {
  return strokes.map((s) => ({ points: s.points.map((p) => ({ ...p })), color: s.color }))
}
function cloneNotes(notes: TextNote[]): TextNote[] {
  return notes.map((n) => ({ ...n }))
}

// Shortest distance from point p to the segment a-b — the building block
// for hit-testing a click against a whole polyline stroke below.
function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  let t = lenSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  const cx = a.x + t * dx
  const cy = a.y + t * dy
  return Math.hypot(p.x - cx, p.y - cy)
}

// Finds the topmost (last-drawn) stroke whose polyline passes within
// STROKE_HIT_RADIUS canvas-pixels of (px, py), for 'move' mode's grab
// hit-test. Points are converted from their stored fractions to pixels at
// the CURRENT canvas size, matching how they're actually drawn.
function hitTestStroke(strokes: Stroke[], px: number, py: number, width: number, height: number): number {
  for (let i = strokes.length - 1; i >= 0; i--) {
    const pts = strokes[i].points
    for (let j = 0; j < pts.length - 1; j++) {
      const a = { x: pts[j].x * width, y: pts[j].y * height }
      const b = { x: pts[j + 1].x * width, y: pts[j + 1].y * height }
      if (distToSegment({ x: px, y: py }, a, b) <= STROKE_HIT_RADIUS) return i
    }
  }
  return -1
}

interface Props {
  mode: AnnotationMode
  color: string
  /**
   * Fired whenever the annotation-only undo/redo stacks change, mirroring
   * AbacusCanvas's onHistoryChange — lets the host app's undo/redo
   * button+shortcut disable/enable correctly when scoped to annotations
   * (see App.tsx's effectiveUndo/effectiveRedo).
   */
  onHistoryChange?: (canUndo: boolean, canRedo: boolean) => void
}

export const AnnotationLayer = forwardRef<AnnotationLayerHandle, Props>(function AnnotationLayer(
  { mode, color, onHistoryChange },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokesRef = useRef<Stroke[]>([])
  const drawingRef = useRef<Stroke | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [notes, setNotes] = useState<TextNote[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  // Mirrors `notes` state so pushHistory (called from plain callbacks, not
  // during render) can always read the LATEST committed notes without
  // needing notes itself in its dependency array. Assigning during render
  // (not in an effect) is safe here — it's a plain synchronous read-model
  // update, not a side effect, so it's always current by the time any
  // event handler below runs.
  const notesRef = useRef(notes)
  notesRef.current = notes
  const historyRef = useRef<{ past: Snapshot[]; future: Snapshot[] }>({ past: [], future: [] })
  const onHistoryChangeRef = useRef(onHistoryChange)
  onHistoryChangeRef.current = onHistoryChange

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const { width, height } = canvas
    ctx.clearRect(0, 0, width, height)
    const all = drawingRef.current ? [...strokesRef.current, drawingRef.current] : strokesRef.current
    for (const stroke of all) {
      if (stroke.points.length < 2) continue
      ctx.beginPath()
      ctx.strokeStyle = stroke.color
      ctx.lineWidth = STROKE_WIDTH
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      stroke.points.forEach((p, i) => {
        const x = p.x * width
        const y = p.y * height
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.stroke()
    }
  }, [])

  // Keeps the canvas's backing store matched to whatever size the window
  // currently is (it changes constantly — see App.tsx's window-fit logic)
  // and redraws the fractional-coordinate strokes at that new size, so
  // marks stay put relative to the abacus/background instead of clipping.
  useEffect(() => {
    const el = containerRef.current
    const canvas = canvasRef.current
    if (!el || !canvas) return
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect
      canvas.width = Math.max(1, Math.round(width))
      canvas.height = Math.max(1, Math.round(height))
      redraw()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [redraw])

  const notifyHistory = useCallback(() => {
    const h = historyRef.current
    onHistoryChangeRef.current?.(h.past.length > 0, h.future.length > 0)
  }, [])

  // Snapshots the CURRENT (pre-mutation) strokes+notes onto the undo stack
  // and clears redo — call this right before the mutation it should be able
  // to undo, same pattern AbacusCanvas's own pushHistory uses. Each call is
  // one whole undoable step: one full pencil stroke (pushed once, at
  // pen-down, not per point), or one note being added/removed — so Ctrl+Z
  // erases an entire drawn line or an entire text box in one go, never a
  // half-drawn line or a single keystroke.
  const pushHistory = useCallback(() => {
    const h = historyRef.current
    h.past.push({ strokes: cloneStrokes(strokesRef.current), notes: cloneNotes(notesRef.current) })
    if (h.past.length > HISTORY_LIMIT) h.past.shift()
    h.future = []
    notifyHistory()
  }, [notifyHistory])

  const undo = useCallback(() => {
    const h = historyRef.current
    if (!h.past.length) return
    const prev = h.past.pop()!
    h.future.push({ strokes: cloneStrokes(strokesRef.current), notes: cloneNotes(notesRef.current) })
    if (h.future.length > HISTORY_LIMIT) h.future.shift()
    strokesRef.current = prev.strokes
    drawingRef.current = null
    setNotes(prev.notes)
    setEditingId(null)
    redraw()
    notifyHistory()
  }, [redraw, notifyHistory])

  const redo = useCallback(() => {
    const h = historyRef.current
    if (!h.future.length) return
    const next = h.future.pop()!
    h.past.push({ strokes: cloneStrokes(strokesRef.current), notes: cloneNotes(notesRef.current) })
    if (h.past.length > HISTORY_LIMIT) h.past.shift()
    strokesRef.current = next.strokes
    drawingRef.current = null
    setNotes(next.notes)
    setEditingId(null)
    redraw()
    notifyHistory()
  }, [redraw, notifyHistory])

  useImperativeHandle(
    ref,
    () => ({
      clear: () => {
        // Only worth an undo step if there was actually something to lose —
        // otherwise clearing an already-empty layer would leave a no-op
        // entry on the stack.
        if (strokesRef.current.length > 0 || notesRef.current.length > 0) pushHistory()
        strokesRef.current = []
        drawingRef.current = null
        setNotes([])
        setEditingId(null)
        redraw()
      },
      undo,
      redo,
    }),
    [redraw, pushHistory, undo, redo]
  )

  const toFraction = useCallback((clientX: number, clientY: number) => {
    const el = containerRef.current
    if (!el) return { x: 0, y: 0 }
    const bbox = el.getBoundingClientRect()
    return {
      x: bbox.width ? (clientX - bbox.left) / bbox.width : 0,
      y: bbox.height ? (clientY - bbox.top) / bbox.height : 0,
    }
  }, [])

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (mode === 'pencil') {
        e.currentTarget.setPointerCapture?.(e.pointerId)
        // Snapshot BEFORE this stroke exists, once per pen-down — not per
        // point in handlePointerMove — so undo removes the whole line just
        // drawn in a single step, not one point at a time.
        pushHistory()
        drawingRef.current = { points: [toFraction(e.clientX, e.clientY)], color }
        redraw()
      } else if (mode === 'text') {
        // Only fires for clicks on empty space — existing text boxes stop
        // propagation on their own pointerdown so they don't spawn a new
        // note underneath themselves (see the textarea below).
        //
        // preventDefault matters here: the click's target at dispatch time
        // is this (non-focusable) div/canvas, not the textarea we're about
        // to mount. Without this, the browser's own default mousedown
        // behavior runs AFTER our synchronous React commit — which already
        // focused the new textarea via autoFocus — and blurs it right back
        // out because the *original* target wasn't focusable, instantly
        // wiping the just-created empty note (see handleNoteBlur). This is
        // what made the text tool silently do nothing on click.
        e.preventDefault()
        // Snapshot BEFORE this note exists — undo removes the whole text
        // box (however much was typed into it) as one step, matching the
        // pencil stroke's one-action-per-line granularity above. If the box
        // ends up never typed into (see handleNoteBlur), the live state
        // after that auto-drop already matches this snapshot, so the entry
        // is a harmless no-op rather than a real undo step.
        pushHistory()
        const p = toFraction(e.clientX, e.clientY)
        const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        setNotes((prev) => [...prev, { id, x: p.x, y: p.y, text: '', color }])
        setEditingId(id)
      } else if (mode === 'move') {
        const canvas = canvasRef.current
        if (!canvas) return
        const bbox = e.currentTarget.getBoundingClientRect()
        const px = ((e.clientX - bbox.left) / bbox.width) * canvas.width
        const py = ((e.clientY - bbox.top) / bbox.height) * canvas.height
        const index = hitTestStroke(strokesRef.current, px, py, canvas.width, canvas.height)
        if (index === -1) return
        e.currentTarget.setPointerCapture?.(e.pointerId)
        // One undo step for the whole drag, taken up front — matches the
        // pencil/text tools' one-push-per-action granularity, so Ctrl+Z
        // undoes the entire drag back to where the stroke started.
        pushHistory()
        dragRef.current = {
          type: 'stroke',
          index,
          startFrac: toFraction(e.clientX, e.clientY),
          originalPoints: strokesRef.current[index].points.map((p) => ({ ...p })),
        }
      }
    },
    [mode, color, toFraction, redraw, pushHistory]
  )

  // Starts dragging a text note via its own grab handle — independent of
  // `mode`, since notes carry their own always-on handle rather than
  // needing a dedicated tool the way strokes do (see the AnnotationMode
  // comment above).
  const handleNoteDragStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, note: TextNote) => {
      e.stopPropagation()
      e.preventDefault()
      e.currentTarget.setPointerCapture?.(e.pointerId)
      pushHistory()
      dragRef.current = { type: 'note', id: note.id, startFrac: toFraction(e.clientX, e.clientY), originX: note.x, originY: note.y }
    },
    [toFraction, pushHistory]
  )

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (drag) {
        const cur = toFraction(e.clientX, e.clientY)
        const dx = cur.x - drag.startFrac.x
        const dy = cur.y - drag.startFrac.y
        if (drag.type === 'stroke') {
          strokesRef.current[drag.index] = {
            ...strokesRef.current[drag.index],
            points: drag.originalPoints.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          }
          redraw()
        } else {
          const nx = drag.originX + dx
          const ny = drag.originY + dy
          setNotes((prev) => prev.map((n) => (n.id === drag.id ? { ...n, x: nx, y: ny } : n)))
        }
        return
      }
      if (mode !== 'pencil' || !drawingRef.current) return
      drawingRef.current.points.push(toFraction(e.clientX, e.clientY))
      redraw()
    },
    [mode, toFraction, redraw]
  )

  const handlePointerUp = useCallback(() => {
    if (dragRef.current) {
      dragRef.current = null
      return
    }
    if (!drawingRef.current) return
    strokesRef.current.push(drawingRef.current)
    drawingRef.current = null
    redraw()
  }, [redraw])

  const updateNoteText = useCallback((id: string, text: string) => {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, text } : n)))
  }, [])

  // Drops a note the moment it's created and never typed into — so tapping
  // the text tool and clicking around without writing anything doesn't
  // leave a trail of empty boxes behind.
  const handleNoteBlur = useCallback((id: string) => {
    setEditingId((cur) => (cur === id ? null : cur))
    setNotes((prev) => prev.filter((n) => n.id !== id || n.text.trim() !== ''))
  }, [])

  const removeNote = useCallback(
    (id: string) => {
      pushHistory()
      setNotes((prev) => prev.filter((n) => n.id !== id))
    },
    [pushHistory]
  )

  const cursor =
    mode === 'pencil' ? 'crosshair' : mode === 'text' ? 'text' : mode === 'move' ? 'grab' : undefined

  return (
    <div
      ref={containerRef}
      className="annotation-layer"
      style={{ pointerEvents: mode === 'none' ? 'none' : 'auto', cursor }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      <canvas ref={canvasRef} className="annotation-canvas" />
      {notes.map((n) => (
        <div
          key={n.id}
          className="annotation-note-wrap"
          // Explicit 'auto' (not inherited) so a placed text box stays
          // editable and draggable no matter what `mode` the layer itself
          // is in — pointer-events is an inherited CSS property, so without
          // this the box would silently go dead the moment no tool (or a
          // different tool) is selected, since it would inherit 'none'/
          // whatever the container's own value is instead of staying
          // interactive on its own.
          style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%`, pointerEvents: 'auto' }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div
            className="annotation-note-handle"
            title="Drag to move"
            onPointerDown={(e) => handleNoteDragStart(e, n)}
          />
          <textarea
            className="annotation-note"
            value={n.text}
            placeholder="Type…"
            autoFocus={editingId === n.id}
            rows={1}
            style={{ color: n.color }}
            onFocus={() => setEditingId(n.id)}
            onChange={(e) => updateNoteText(n.id, e.target.value)}
            onBlur={() => handleNoteBlur(n.id)}
          />
          {editingId === n.id && (
            <button
              type="button"
              className="annotation-note-remove"
              title="Delete text box"
              // mousedown (not click) so this fires before the textarea's
              // own onBlur clears editingId out from under it.
              onMouseDown={(e) => {
                e.preventDefault()
                removeNote(n.id)
              }}
            >
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  )
})
