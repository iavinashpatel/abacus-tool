import { useEffect, useRef, useImperativeHandle, forwardRef, useCallback } from 'react'

export interface AbacusCanvasHandle {
  readValue: () => number
  setValue: (n: number) => void
  clear: () => void
  lock: () => void
  /** NOT part of the original component — see the undo/redo history block below. */
  undo: () => void
  redo: () => void
}
export interface Scale {
  dist: number; topM: number; numH: number; leftM: number; flw: number
  rodW: number; bw: number; bh: number; font: number
}
// sm = compact/inline, md = default, lg = full standalone tool, card = same
// bead size as md but shorter top margin — kept around as fixed reference
// points (and for any future host that wants a plain preset instead of
// continuous sizing), but the live floating tool no longer picks one of
// these directly. See deriveScale() below.
export const ABACUS_SCALES: Record<'sm' | 'md' | 'lg' | 'card', Scale> = {
  sm:   { dist: 30, topM: 16, numH: 12, leftM: 4, flw: 4, rodW: 3, bw: 24, bh: 13, font: 10 },
  md:   { dist: 48, topM: 32, numH: 18, leftM: 6, flw: 7, rodW: 4, bw: 42, bh: 22, font: 14 },
  lg:   { dist: 64, topM: 58, numH: 28, leftM: 8, flw: 9, rodW: 5, bw: 58, bh: 30, font: 22 },
  card: { dist: 48, topM: 14, numH: 14, leftM: 6, flw: 7, rodW: 4, bw: 42, bh: 22, font: 14 },
}
// NOT part of the original component — lets the host app size the abacus
// continuously (any multiple of 'lg', not just the 4 fixed presets above)
// so it can grow or shrink smoothly to fill however much screen space is
// actually available instead of jumping between a handful of fixed steps.
// Every field is just a scaled-and-rounded copy of 'lg' — same shape the
// drawing/hit-testing code already consumes via the Scale type, so this
// touches none of that logic, only how its input numbers are produced.
const SCALE_BASE = ABACUS_SCALES.lg
export function deriveScale(factor: number): Scale {
  const r = (n: number) => Math.max(1, Math.round(n * factor))
  return {
    dist: r(SCALE_BASE.dist), topM: r(SCALE_BASE.topM), numH: r(SCALE_BASE.numH),
    leftM: r(SCALE_BASE.leftM), flw: r(SCALE_BASE.flw), rodW: r(SCALE_BASE.rodW),
    bw: r(SCALE_BASE.bw), bh: r(SCALE_BASE.bh), font: r(SCALE_BASE.font),
  }
}
// NOT part of the original component — bounds for the host app's add/remove
// rod controls. 5 is the smallest board that's still recognizably a soroban;
// 21 is a generous ceiling before the frame gets awkwardly wide on screen.
export const MIN_RODS = 5
export const MAX_RODS = 21
// NOT part of the original component's shape — the five colors below used
// to be plain module-level constants baked directly into paint()'s draw
// calls. They're now a parameterized object instead, so the host app can
// offer color customization (see the `colors` prop further down) — but
// DEFAULT_ABACUS_COLORS holds the exact same five literal values the
// original constants did, so with no `colors` prop supplied the rendered
// output is byte-for-byte identical to before. Nothing about the bead-path
// math, applyClick's cascade logic, or drawing ORDER changes here — only
// which variable each draw call reads its color from.
export interface AbacusColors {
  frame: string
  rod: string
  beadActive: string
  beadIdle: string
  stroke: string
}
export const DEFAULT_ABACUS_COLORS: AbacusColors = {
  frame: '#5C2A0A',
  rod: 'rgba(180,80,20,0.55)',
  beadActive: '#8B3A1A',
  beadIdle: '#F8F8E9',
  stroke: '#333',
}
interface Bead { heaven: boolean; order: number; active: boolean }
interface Rod  { pos: number; beads: Bead[]; value: number }
function makeRods(n: number): Rod[] {
  return Array.from({ length: n }, (_, i) => ({
    pos: i + 1, value: 0,
    beads: Array.from({ length: 5 }, (_, j) => ({ heaven: j === 0, order: j, active: false })),
  }))
}
// NOT part of the original component — deep-copies board state for the
// undo/redo history stack. Doesn't touch makeRods/applyClick, just mirrors
// the shape they produce.
function cloneRods(rods: Rod[]): Rod[] {
  return rods.map((r) => ({ pos: r.pos, value: r.value, beads: r.beads.map((b) => ({ ...b })) }))
}
function xOf(rod: Rod, s: Scale) { return s.leftM + rod.pos * s.dist }
function beadCenter(rod: Rod, bead: Bead, tf: number, s: Scale) {
  return {
    x: xOf(rod, s),
    y: bead.heaven
      ? bead.active ? tf + heavenH(s) - s.bh / 2 - s.flw / 2 : tf + s.bh / 2 + s.flw / 2
      : bead.active ? tf + heavenH(s) + (bead.order - 1) * s.bh + s.bh / 2 + s.flw / 2
                     : tf + heavenH(s) + bead.order * s.bh + s.bh / 2 + s.flw / 2,
  }
}
function heavenH(s: Scale) { return s.bh * 2 + s.flw }
function earthH(s: Scale)  { return s.bh * 5 }
function frameH(s: Scale)  { return heavenH(s) + earthH(s) + s.flw }
function drawPath(ctx: CanvasRenderingContext2D, rod: Rod, bead: Bead, tf: number, s: Scale) {
  const { x, y } = beadCenter(rod, bead, tf, s)
  const hw = s.bw / 2, hh = s.bh / 2, nw = s.bw / 6
  ctx.beginPath()
  ctx.moveTo(x - hw, y); ctx.lineTo(x + hw, y); ctx.lineTo(x + nw, y - hh); ctx.lineTo(x - nw, y - hh)
  ctx.lineTo(x - hw, y); ctx.lineTo(x - nw, y + hh); ctx.lineTo(x + nw, y + hh); ctx.lineTo(x + hw, y)
}
function paint(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, rods: Rod[], n: number, tf: number, s: Scale, colors: AbacusColors) {
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  rods.forEach(r => {
    ctx.save(); ctx.strokeStyle = colors.rod; ctx.lineWidth = s.rodW
    ctx.shadowColor = 'rgba(0,0,0,0.2)'; ctx.shadowOffsetX = 1; ctx.shadowOffsetY = 1; ctx.shadowBlur = 3
    ctx.beginPath(); ctx.moveTo(xOf(r, s), tf); ctx.lineTo(xOf(r, s), tf + frameH(s)); ctx.stroke(); ctx.restore()
  })
  ctx.save(); ctx.strokeStyle = colors.frame; ctx.lineWidth = s.flw
  ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowOffsetX = 2; ctx.shadowOffsetY = 2; ctx.shadowBlur = 6
  const w = s.dist * (n + 1)
  ctx.beginPath(); ctx.rect(s.leftM, tf, w, frameH(s))
  ctx.moveTo(s.leftM + s.flw / 2, tf + heavenH(s)); ctx.lineTo(s.leftM + w - s.flw / 2, tf + heavenH(s))
  ctx.stroke()
  const mid = Math.floor(n / 2); ctx.lineWidth = 1; ctx.fillStyle = '#fff'
  for (let i = 0; i < n; i++) if ((i - mid) % 3 === 0) {
    ctx.beginPath(); ctx.arc(s.leftM + (i + 1) * s.dist, tf + heavenH(s), 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
  }
  ctx.restore()
  rods.forEach(r => {
    r.beads.forEach(b => {
      ctx.save(); ctx.fillStyle = b.active ? colors.beadActive : colors.beadIdle; ctx.strokeStyle = colors.stroke
      ctx.lineWidth = 0.8; ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowOffsetX = 1; ctx.shadowOffsetY = 1; ctx.shadowBlur = 3
      drawPath(ctx, r, b, tf, s); ctx.fill(); ctx.stroke(); ctx.restore()
    })
    ctx.save(); ctx.font = `bold ${s.font}px monospace`; ctx.textAlign = 'center'
    ctx.fillStyle = r.value > 0 ? '#5C1020' : '#bbb'
    ctx.fillText(String(r.value), xOf(r, s), s.topM); ctx.restore()
  })
}
function getBead(rod: Rod, heaven: boolean, order: number) {
  return rod.beads.find(b => b.heaven === heaven && b.order === order)
}
let beadAudio: HTMLAudioElement | null = null
function playBeadSound() {
  if (typeof window === 'undefined') return
  if (!beadAudio) beadAudio = new Audio('/clac.wav')
  beadAudio.currentTime = 0
  beadAudio.play().catch(() => {})
}
function applyClick(bead: Bead, rod: Rod) {
  if (bead.heaven) {
    bead.active = !bead.active; rod.value += bead.active ? 5 : -5
  } else {
    if (bead.active) {
      bead.active = false; rod.value--
      for (let i = bead.order + 1; i <= 4; i++) { const nb = getBead(rod, false, i); if (nb?.active) { nb.active = false; rod.value-- } }
    } else {
      bead.active = true; rod.value++
      for (let i = 1; i < bead.order; i++) { const nb = getBead(rod, false, i); if (nb && !nb.active) { nb.active = true; rod.value++ } }
    }
  }
}
export function canvasSize(numRods: number, s: Scale) {
  const tf = s.topM + s.numH
  const w  = s.dist * (numRods + 1) + s.leftM * 2
  const h  = tf + frameH(s) + 10
  return { w, h, tf }
}
// NOT part of the original component — how many past/future snapshots the
// undo/redo stacks keep before dropping the oldest.
const HISTORY_LIMIT = 100
interface Props {
  numRods: number
  // A full Scale object rather than a preset key — the host app derives one
  // continuously via deriveScale() to fit whatever space is available.
  // Defaults to the 'lg' preset itself (factor 1) if omitted.
  scale?: Scale
  locked?: boolean
  className?: string
  /**
   * NOT part of the original component — mutes the bead click sound without
   * touching applyClick or any drawing code.
   */
  muted?: boolean
  /**
   * NOT part of the original component — so the host app can drive an
   * external total-value readout without touching bead-path math, the
   * applyClick cascade, or the color constants. Fired after every state
   * mutation (bead click, setValue, clear, undo, redo) with the freshly
   * computed total.
   */
  onChange?: (value: number) => void
  /**
   * NOT part of the original component — lets the host app enable/disable
   * undo/redo buttons. Fired whenever the history stacks change.
   */
  onHistoryChange?: (canUndo: boolean, canRedo: boolean) => void
  /**
   * NOT part of the original component — lets the host app recolor the
   * frame/rods/beads without touching bead-path math, the applyClick
   * cascade, or drawing order (see AbacusColors/DEFAULT_ABACUS_COLORS
   * above). Defaults to the exact original hardcoded colors when omitted.
   */
  colors?: AbacusColors
}
export const AbacusCanvas = forwardRef<AbacusCanvasHandle, Props>(
  function AbacusCanvas({ numRods, scale = SCALE_BASE, locked = false, className, muted = false, onChange, onHistoryChange, colors = DEFAULT_ABACUS_COLORS }, ref) {
    const s          = scale
    const canvasRef  = useRef<HTMLCanvasElement>(null)
    const rodsRef    = useRef<Rod[]>(makeRods(numRods))
    const lockedRef  = useRef(locked)
    const mutedRef   = useRef(muted)
    // NOT part of the original component — undo/redo stacks of full-board
    // snapshots. Never touches applyClick; it just remembers board state
    // from before each click so it can be restored.
    const historyRef = useRef<{ past: Rod[][]; future: Rod[][] }>({ past: [], future: [] })
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange
    const onHistoryChangeRef = useRef(onHistoryChange)
    onHistoryChangeRef.current = onHistoryChange
    const { w: cW, h: cH, tf } = canvasSize(numRods, s)
    const totalValue = useCallback(() => {
      return rodsRef.current.reduce((total, r, i) => total + r.value * Math.pow(10, numRods - 1 - i), 0)
    }, [numRods])
    const redraw = useCallback(() => {
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      paint(ctx, canvas, rodsRef.current, numRods, tf, s, colors)
    }, [numRods, tf, s, colors])
    const notifyHistory = useCallback(() => {
      onHistoryChangeRef.current?.(historyRef.current.past.length > 0, historyRef.current.future.length > 0)
    }, [])
    const resetHistory = useCallback(() => {
      historyRef.current = { past: [], future: [] }
      notifyHistory()
    }, [notifyHistory])
    const pushHistory = useCallback(() => {
      const h = historyRef.current
      h.past.push(cloneRods(rodsRef.current))
      if (h.past.length > HISTORY_LIMIT) h.past.shift()
      h.future = []
      notifyHistory()
    }, [notifyHistory])
    // Rebuilds the board when the rod COUNT changes — but unlike a full
    // reset, it preserves whatever's already on the shared rods instead of
    // wiping the board, so clicking the add/remove-rod buttons doesn't
    // erase what's already been entered. Never fires on a scale/preset
    // change, so resizing the host window never wipes anything either.
    useEffect(() => {
      const current = rodsRef.current
      if (current.length === numRods) return
      rodsRef.current = numRods > current.length
        ? [...current, ...makeRods(numRods).slice(current.length)]
        : current.slice(0, numRods)
      // Old snapshots don't match the new rod count, so they can't be
      // replayed safely — start the undo/redo history over.
      resetHistory()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [numRods])
    useEffect(() => { lockedRef.current = locked }, [locked])
    useEffect(() => { mutedRef.current = muted }, [muted])
    // NOT part of the original component's effect shape — originally this
    // canvas.width/height sync + redraw lived inside the numRods-only effect
    // above, so it ran once on mount and never again. Any host app (like
    // this one) that changes `scale` after mount — e.g. picking a different
    // derived scale as the window resizes — left the <canvas>
    // element's backing-store size stuck at whatever it was on first mount.
    // Bead paths for drawing AND click hit-testing are computed from the
    // CURRENT scale's constants, so once size and scale disagreed, beads
    // beyond the stale backing-store bounds stopped registering clicks
    // entirely, and beads within it painted onto a canvas that was never
    // actually redrawn again. This keeps size + redraw in sync with the
    // live scale without touching bead-path math, applyClick, or colors.
    useEffect(() => {
      const canvas = canvasRef.current
      if (!canvas) return
      canvas.width = cW; canvas.height = cH
      redraw()
      onChangeRef.current?.(totalValue())
    }, [cW, cH, redraw, totalValue])
    useEffect(() => {
      const canvas = canvasRef.current
      if (!canvas) return
      const handle = (e: MouseEvent | TouchEvent) => {
        if (lockedRef.current) return
        const isTouch = 'touches' in e
        const bbox = canvas.getBoundingClientRect()
        const sx = canvas.width / bbox.width, sy = canvas.height / bbox.height
        let cx: number, cy: number
        if (isTouch) { cx = e.touches[0].clientX; cy = e.touches[0].clientY }
        else         { cx = e.clientX; cy = e.clientY }
        const lx = (cx - bbox.left) * sx, ly = (cy - bbox.top) * sy
        const ctx2 = canvas.getContext('2d')!
        let found = false
        for (let i = 0; i < rodsRef.current.length && !found; i++) {
          for (let j = 0; j < rodsRef.current[i].beads.length && !found; j++) {
            drawPath(ctx2, rodsRef.current[i], rodsRef.current[i].beads[j], tf, s)
            if (ctx2.isPointInPath(lx, ly)) {
              found = true
              pushHistory()
              applyClick(rodsRef.current[i].beads[j], rodsRef.current[i])
            }
          }
        }
        if (found) {
          if (isTouch) e.preventDefault()
          if (!mutedRef.current) playBeadSound()
          redraw()
          onChangeRef.current?.(totalValue())
        }
      }
      canvas.addEventListener('click', handle)
      canvas.addEventListener('touchstart', handle as EventListener, { passive: false })
      return () => {
        canvas.removeEventListener('click', handle)
        canvas.removeEventListener('touchstart', handle as EventListener)
      }
    }, [redraw, tf, s, totalValue, pushHistory])
    useImperativeHandle(ref, () => ({
      readValue: () => totalValue(),
      setValue: (n: number) => {
        const rods = makeRods(numRods)
        let remaining = Math.max(0, n)
        for (let i = 0; i < numRods; i++) {
          const place = Math.pow(10, numRods - 1 - i)
          const digit = Math.floor(remaining / place)
          remaining -= digit * place
          rods[i].value = digit
          const heaven = getBead(rods[i], true, 0)!
          heaven.active = digit >= 5
          for (let b = 1; b <= 4; b++) getBead(rods[i], false, b)!.active = b <= digit % 5
        }
        rodsRef.current = rods
        resetHistory()
        redraw()
        onChangeRef.current?.(totalValue())
      },
      clear: () => {
        rodsRef.current = makeRods(numRods)
        resetHistory()
        redraw()
        onChangeRef.current?.(0)
      },
      lock: () => { lockedRef.current = true },
      undo: () => {
        const h = historyRef.current
        if (!h.past.length) return
        const prev = h.past.pop()!
        h.future.push(cloneRods(rodsRef.current))
        if (h.future.length > HISTORY_LIMIT) h.future.shift()
        rodsRef.current = prev
        redraw()
        onChangeRef.current?.(totalValue())
        notifyHistory()
      },
      redo: () => {
        const h = historyRef.current
        if (!h.future.length) return
        const next = h.future.pop()!
        h.past.push(cloneRods(rodsRef.current))
        if (h.past.length > HISTORY_LIMIT) h.past.shift()
        rodsRef.current = next
        redraw()
        onChangeRef.current?.(totalValue())
        notifyHistory()
      },
    }), [numRods, redraw, totalValue, resetHistory, notifyHistory])
    return (
      <div style={{ overflowX: 'auto' }} className={className}>
        <div style={{ minWidth: cW, width: cW }}>
          <canvas
            ref={canvasRef}
            style={{ display: 'block', cursor: locked ? 'default' : 'pointer', borderRadius: 8, margin: '0 auto' }}
          />
        </div>
      </div>
    )
  }
)
