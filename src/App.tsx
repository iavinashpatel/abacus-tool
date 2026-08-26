import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getCurrentWindow, currentMonitor } from '@tauri-apps/api/window';
import { LogicalPosition, LogicalSize } from '@tauri-apps/api/dpi';
import { AbacusCanvas, deriveScale, MIN_RODS, MAX_RODS, canvasSize, DEFAULT_ABACUS_COLORS } from './components/AbacusCanvas';
import type { AbacusCanvasHandle, AbacusColors } from './components/AbacusCanvas';
import { AnnotationLayer } from './components/AnnotationLayer';
import type { AnnotationLayerHandle, AnnotationMode } from './components/AnnotationLayer';
import SettingsPanel from './components/SettingsPanel';
import ResizeHandles from './components/ResizeHandles';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import './App.css';

const DEFAULT_ROD_COUNT = 13;
const DEFAULT_ANNOTATION_COLOR = '#b0202a';
// Shipped background image (public/default-background.png), shown until the
// user explicitly changes or removes it — see the bgImage state below for
// how "never touched" is told apart from "explicitly removed".
const DEFAULT_BG_IMAGE = '/default-background.png';

// Chrome around the canvas that isn't part of AbacusCanvas's own size math
// — kept in sync with App.css (.stage padding, .drag-strip height) so the
// window-fit effect below can compute an exact target size instead of
// guessing. This is what makes the floating window hug its content instead
// of leaving dead space around it. The controls used to be a panel docked
// beside the canvas (reserving extra width in this chrome budget) — now
// they're a corner-toolbar overlay (see .corner-toolbar in App.css) that
// floats over the canvas instead of sharing space with it, so there's
// nothing to account for here anymore.
const STAGE_PAD_X = 16 + 16; // .stage padding: left 16, right 16
const STAGE_PAD_Y = 2 + 10; // .stage padding: top 2, bottom 10
// Tall enough to hold the corner toolbar's pill (22px buttons + 2px padding
// top/bottom = 26px) without it overlapping the abacus's own number-label
// row below — a dedicated header band, sized to the toolbar exactly rather
// than leaving slack above it. Most of the visible gap above the abacus
// frame is NOT this — it's AbacusCanvas's own topM/numH margin (reserved
// for the per-rod number labels it draws), which is untouchable bead-path
// layout math, not chrome this file controls.
const DRAG_STRIP_H = 26;

// Slack subtracted on top of the 95%-of-screen target, to absorb the gap
// between the hand-measured chrome estimate above and what the layout
// engine actually renders (subpixel flex-gap rounding, etc.). Without this,
// the fit target had ZERO margin at some rod counts — any tiny mismatch
// tipped .abacus-wrap's overflow:auto into showing a scrollbar. Better to
// always leave a visible sliver of slack than to size exactly to the edge.
const FIT_MARGIN = 24;

// Continuous scale factor bounds passed to deriveScale(). 1.0 reproduces the
// old 'lg' preset exactly; below/above that the abacus shrinks/grows smoothly
// instead of jumping between the old sm/md/lg steps. The upper bound is a
// generous ceiling (well beyond what any real monitor + rod count combo will
// ever hit) rather than a meaningful design limit — pickScaleFactor's binary
// search just needs *some* bracket to search within.
const MIN_SCALE_FACTOR = 0.25;
const MAX_SCALE_FACTOR = 3;
const FACTOR_SEARCH_STEPS = 20;

// Finds the largest continuous scale factor whose rendered canvas still fits
// within (width, height), for the given rod count. Replaces the old discrete
// pickScale()'s "try lg, then md, then sm" table lookup with a binary search
// over deriveScale(factor) — because deriveScale rounds every dimension to
// whole pixels, canvasSize(factor) isn't perfectly monotonic/linear at the
// pixel level, but it's monotonic enough (larger factor never produces a
// smaller canvas) for bisection to converge on the right answer.
function pickScaleFactor(width: number, height: number, rodCount: number): number {
  let lo = MIN_SCALE_FACTOR;
  let hi = MAX_SCALE_FACTOR;
  // If even the smallest factor doesn't fit, just use it anyway — there's no
  // smaller option, and canvasSize's own minimums keep the abacus usable.
  const { w: minW, h: minH } = canvasSize(rodCount, deriveScale(MIN_SCALE_FACTOR));
  if (minW > width || minH > height) return MIN_SCALE_FACTOR;
  for (let i = 0; i < FACTOR_SEARCH_STEPS; i++) {
    const mid = (lo + hi) / 2;
    const { w, h } = canvasSize(rodCount, deriveScale(mid));
    if (w <= width && h <= height) lo = mid;
    else hi = mid;
  }
  return lo;
}

export default function App() {
  const [rodCount, setRodCount] = useState(DEFAULT_ROD_COUNT);
  const [scaleFactor, setScaleFactor] = useState(1);
  const [muted, setMuted] = useState(false);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  // Background image behind the abacus, in place of the raw transparent
  // window (tauri.conf.json: "transparent": true). Stored as a data URL (or
  // DEFAULT_BG_IMAGE) and persisted in localStorage so it survives app
  // restarts — a purely local/offline preference, no filesystem plugin
  // needed. Three states share one string, told apart by the localStorage
  // value itself:
  //   - key absent      -> never touched -> shows DEFAULT_BG_IMAGE
  //   - key === ''       -> explicitly removed -> transparent (null)
  //   - key === data URL -> user's own custom image
  // ('' is used instead of removeItem so "removed" persists as its own
  // state rather than reverting to "never touched" on next launch.)
  const [bgImage, setBgImage] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem('abacus-bg-image');
      if (saved === null) return DEFAULT_BG_IMAGE;
      return saved === '' ? null : saved;
    } catch {
      return DEFAULT_BG_IMAGE;
    }
  });
  // Custom frame/rod/bead colors, passed through to AbacusCanvas's `colors`
  // prop (see that file — defaults there are byte-identical to the
  // original hardcoded constants). Persisted the same way as bgImage.
  const [colors, setColors] = useState<AbacusColors>(() => {
    try {
      const saved = localStorage.getItem('abacus-colors');
      return saved ? { ...DEFAULT_ABACUS_COLORS, ...JSON.parse(saved) } : DEFAULT_ABACUS_COLORS;
    } catch {
      return DEFAULT_ABACUS_COLORS;
    }
  });
  // Pencil/text annotation tools (see AnnotationLayer.tsx) — persisted the
  // same way as bgImage/colors above (a purely local/offline preference).
  const [annotationMode, setAnnotationMode] = useState<AnnotationMode>('none');
  const [annotationColor, setAnnotationColor] = useState<string>(() => {
    try {
      return localStorage.getItem('abacus-annotation-color') || DEFAULT_ANNOTATION_COLOR;
    } catch {
      return DEFAULT_ANNOTATION_COLOR;
    }
  });
  // Annotations (pencil strokes / text boxes) get their OWN undo/redo
  // history, entirely separate from the abacus's `history` state above —
  // see effectiveUndo/effectiveRedo below for how Ctrl+Z/Ctrl+Y and the
  // toolbar buttons pick which one to act on based on annotationMode.
  const [annotationHistory, setAnnotationHistory] = useState({ canUndo: false, canRedo: false });
  const annotationRef = useRef<AnnotationLayerHandle>(null);
  const abacusRef = useRef<AbacusCanvasHandle>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Tracks the rod count the window was last sized for, so the effect below
  // can tell "just mounted" apart from "rod count actually changed" and pick
  // the right strategy for each (see that effect's comment). Starts equal to
  // the initial rodCount on purpose — that equality is what marks the very
  // first run as the mount case.
  const prevRodCountRef = useRef(rodCount);
  // The logical window size (including chrome) that the window-fit effect
  // below last asked for (or that the ResizeObserver safety-net confirmed
  // is actually current — see both effects' comments). Read-and-updated
  // SYNCHRONOUSLY, never behind an await, so it always reflects the latest
  // intended target the instant a rod-count change is processed — this is
  // what lets rapid repeated add/remove-rod clicks compose correctly
  // instead of racing each other (see the window-fit effect's comment).
  const lastWindowWidthRef = useRef<number | null>(null);
  const lastWindowHeightRef = useRef<number | null>(null);
  // Always-current rodCount for the ResizeObserver callback below, which
  // (deliberately — see its comment) is created ONCE and never torn down,
  // so it can't read rodCount from its own effect closure without going
  // stale. Kept in sync unconditionally on every render, which is safe
  // here because it's only ever read from an effect/event callback, never
  // during rendering itself.
  const rodCountRef = useRef(rodCount);
  rodCountRef.current = rodCount;

  // Keeps the native window sized to the abacus as the rod count changes.
  //
  // Two real bugs were found and fixed getting here, in order:
  //
  //  1. The window-fit math itself (below) grows/shrinks from the window's
  //     own last-known size by exactly what the added/removed rod(s) need,
  //     composed synchronously (lastWindowWidthRef/lastWindowHeightRef) so
  //     rapid repeated clicks accumulate correctly instead of racing each
  //     other — but for a long time this made no visible difference,
  //     because...
  //  2. ...Tauri's own permission system (src-tauri/capabilities/default.json)
  //     never granted this app the right to call setSize()/innerSize()/
  //     scaleFactor() at all — every call was silently rejected ("not
  //     allowed by ACL"), so no programmatic resize ever took effect
  //     regardless of how the target size was computed. Fixed by adding
  //     those permissions there.
  //
  // With setSize() actually working, a THIRD, more subtle issue showed up:
  // growing a window only ever moves its bottom-right edge — the OS leaves
  // the top-left corner fixed — so widening a window centered for a small
  // size pushes its right edge off the monitor. Fixed by explicitly
  // re-centering (setPosition) within the monitor's usable area every time
  // this effect resizes the window, on mount and on every rod-count change.
  //
  //  - On MOUNT there's no baseline yet, so fit to 95% of the monitor's
  //    usable area (the one place an estimate is unavoidable).
  //  - On a rod-count CHANGE, grow/shrink the last known target by exactly
  //    what the added/removed rod(s) need at the CURRENT scale
  //    (deriveScale(scaleFactor).dist per rod), then only fall back to a
  //    smaller scale if that would exceed the screen budget.
  useLayoutEffect(() => {
    // Guard: this component can also render outside an actual Tauri
    // window (e.g. `npm run build` served directly in a browser for
    // preview/testing) where the Tauri IPC bridge doesn't exist and
    // getCurrentWindow() throws. Skip the resize there instead of taking
    // the whole app down.
    if (!('__TAURI_INTERNALS__' in window)) return;
    const prevRodCount = prevRodCountRef.current;
    prevRodCountRef.current = rodCount;
    const chromeW = STAGE_PAD_X;
    const chromeH = STAGE_PAD_Y + DRAG_STRIP_H;
    const win = getCurrentWindow();
    const isMount =
      prevRodCount === rodCount || lastWindowWidthRef.current == null || lastWindowHeightRef.current == null;

    // Synchronous, no-await step: composes this run's request onto the
    // running total immediately, so a burst of clicks accumulates correctly
    // regardless of how many of their async bodies below end up cancelled.
    let optimisticWidth: number;
    let optimisticHeight: number;
    if (isMount) {
      // No baseline yet — placeholder only, replaced by the real fit below
      // before anything is ever requested from the OS.
      optimisticWidth = lastWindowWidthRef.current ?? 980;
      optimisticHeight = lastWindowHeightRef.current ?? 360;
    } else {
      const s = deriveScale(scaleFactor);
      optimisticWidth = lastWindowWidthRef.current! + s.dist * (rodCount - prevRodCount);
      optimisticHeight = lastWindowHeightRef.current!;
    }
    lastWindowWidthRef.current = optimisticWidth;
    lastWindowHeightRef.current = optimisticHeight;

    let cancelled = false;
    void (async () => {
      try {
        // Ask Tauri itself for the monitor's usable area instead of the
        // WebView's own window.screen.availWidth/availHeight — WebView2 on
        // Windows is known to report screen.avail* inconsistently against the
        // OS's actual DPI scale (sometimes physical pixels, sometimes
        // logical), which silently shrank the computed budget whenever it
        // didn't match what LogicalSize expects. currentMonitor() returns
        // size in PHYSICAL pixels plus the monitor's own scaleFactor
        // side-by-side, so converting via toLogical() here is guaranteed
        // consistent with the units setSize()/LogicalSize use below.
        const monitor = await currentMonitor();
        if (cancelled) return;
        const avail = monitor
          ? monitor.size.toLogical(monitor.scaleFactor)
          : { width: window.screen.availWidth, height: window.screen.availHeight };
        // Monitor's own top-left corner in logical px (0,0 on a single-
        // monitor setup, but non-zero on multi-monitor layouts) — needed so
        // the re-centering below lands within THIS monitor's bounds, not
        // just anywhere with the right width/height relative to (0,0).
        const monOrigin = monitor ? monitor.position.toLogical(monitor.scaleFactor) : { x: 0, y: 0 };
        const maxContentW = Math.max(200, avail.width * 0.95 - chromeW - FIT_MARGIN);
        const maxContentH = Math.max(150, avail.height * 0.95 - chromeH - FIT_MARGIN);

        let factor: number;
        let width: number;
        let height: number;
        if (isMount) {
          factor = pickScaleFactor(maxContentW, maxContentH, rodCount);
          const sz = canvasSize(rodCount, deriveScale(factor));
          width = sz.w + chromeW;
          height = sz.h + chromeH;
        } else if (optimisticWidth - chromeW <= maxContentW && optimisticHeight - chromeH <= maxContentH) {
          // Fits within the screen budget at the current scale — just resize
          // the window to the accumulated target, no scale change needed.
          factor = scaleFactor;
          width = optimisticWidth;
          height = optimisticHeight;
        } else {
          // Would exceed the screen — clamp to the budget and fall back to
          // the largest scale that still fits there.
          factor = pickScaleFactor(maxContentW, maxContentH, rodCount);
          const sz = canvasSize(rodCount, deriveScale(factor));
          width = sz.w + chromeW;
          height = sz.h + chromeH;
        }
        // Refine the synchronous placeholder/optimistic value with the final
        // (monitor-checked) answer, so later runs chain off the real target.
        lastWindowWidthRef.current = width;
        lastWindowHeightRef.current = height;
        setScaleFactor(factor);

        // Re-center within the monitor's usable area every time — growing a
        // window only moves its bottom-right edge, so without this a window
        // centered for a small size drifts off-screen to the right/bottom
        // as it grows (see the effect comment above).
        const posX = monOrigin.x + Math.max(0, (avail.width - width) / 2);
        const posY = monOrigin.y + Math.max(0, (avail.height - height) / 2);

        // Verify the resize actually landed and retry if not, instead of
        // firing setSize()/setPosition() once and trusting them — belt and
        // braces now that we know a rejected/ignored native call can fail
        // completely silently on this OS/window combo.
        for (let attempt = 1; attempt <= 3; attempt++) {
          await win.setSize(new LogicalSize(width, height));
          if (cancelled) return;
          await win.setPosition(new LogicalPosition(posX, posY));
          if (cancelled) return;
          const [actualPhysical, sc] = await Promise.all([win.innerSize(), win.scaleFactor()]);
          if (cancelled) return;
          const actualLogical = actualPhysical.toLogical(sc);
          const landed = Math.abs(actualLogical.width - width) < 3 && Math.abs(actualLogical.height - height) < 3;
          if (landed) break;
          await new Promise((resolve) => setTimeout(resolve, 80));
        }
      } catch (err) {
        // Never let a rejected/unsupported native call take the resize
        // logic down silently — log it so it's at least visible in dev
        // tools, instead of the window just quietly stopping resizing.
        console.error('window-fit resize failed', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rodCount]);

  // Independent of the window-fit effect above: this measures whatever
  // space is actually available and picks the largest scale factor that
  // still fits, so the abacus never gets clipped — a continuous,
  // always-live safety net that corrects for ANY mismatch between what the
  // window-fit effect optimistically asked for and what the window/screen
  // actually ended up giving it (manual drag-resize, or the window-fit
  // effect's monitor-size estimate overshooting reality), regardless of the
  // reason.
  //
  // It also TRIMS the window itself after a manual drag-resize settles.
  // pickScaleFactor is bound by whichever dimension is tighter — dragging
  // the window to a different aspect ratio than the abacus's own (e.g.
  // wider without also taller) leaves the OTHER dimension's surplus as
  // permanent dead margin, since only the scale (not the window) reacts to
  // a manual resize otherwise. Once the abacus's best-fit scale for the new
  // size is known, this snaps the window down to exactly the content size
  // at that scale, so dragging can only ever change the abacus's scale —
  // never leave blank padding around it.
  //
  // IMPORTANT: this observer is created ONCE, on mount, and deliberately
  // has an EMPTY dependency array — it must never be torn down and
  // recreated on rodCount changes, or a rod-count change arriving before
  // the previous resize settles would permanently lose its chance to
  // correct anything (ResizeObserver skips its own first callback after
  // every fresh observe() call). rodCountRef (kept current every render,
  // see above) stands in for the closed-over rodCount this effect can't
  // depend on.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let first = true;
    let trimTimer: number | undefined;
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      if (first) {
        // Skip only the very first callback ResizeObserver fires (upon
        // this initial observe() call), which reports the pre-fit default
        // window size — not a real settle worth reacting to.
        first = false;
        return;
      }
      const rods = rodCountRef.current;
      const factor = pickScaleFactor(width, height, rods);
      setScaleFactor(factor);
      // Re-sync the window-fit effect's growth baseline to reality — covers
      // both the settle of its own programmatic resize and a genuine manual
      // drag-resize, so the next rod-count change grows from wherever the
      // window actually is now instead of a stale target.
      const chromeW = STAGE_PAD_X;
      const chromeH = STAGE_PAD_Y + DRAG_STRIP_H;
      lastWindowWidthRef.current = width + chromeW;
      lastWindowHeightRef.current = height + chromeH;

      // Debounced trim: wait for resizing to pause (a live drag fires this
      // callback continuously) before touching setSize ourselves, so we
      // never fight the OS's own in-progress drag-resize.
      if (trimTimer != null) window.clearTimeout(trimTimer);
      trimTimer = window.setTimeout(() => {
        if (!('__TAURI_INTERNALS__' in window)) return;
        const { w: neededW, h: neededH } = canvasSize(rods, deriveScale(factor));
        const targetW = neededW + chromeW;
        const targetH = neededH + chromeH;
        const currentW = width + chromeW;
        const currentH = height + chromeH;
        if (Math.abs(targetW - currentW) <= 3 && Math.abs(targetH - currentH) <= 3) return;
        lastWindowWidthRef.current = targetW;
        lastWindowHeightRef.current = targetH;
        // setSize alone is enough here (no re-centering): shrinking only
        // ever pulls the bottom-right edge in toward the fixed top-left
        // corner, so it can't drift the window off-screen the way growing
        // can (see the window-fit effect's comment above).
        void getCurrentWindow()
          .setSize(new LogicalSize(targetW, targetH))
          .catch((err) => console.error('trim-slack resize failed', err));
      }, 200);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (trimTimer != null) window.clearTimeout(trimTimer);
    };
  }, []);

  const handleReset = useCallback(() => abacusRef.current?.clear(), []);
  const handleClose = useCallback(() => void getCurrentWindow().close(), []);
  const handleMinimize = useCallback(() => void getCurrentWindow().minimize(), []);
  const handleAddRod = useCallback(() => setRodCount((n) => Math.min(MAX_RODS, n + 1)), []);
  const handleRemoveRod = useCallback(() => setRodCount((n) => Math.max(MIN_RODS, n - 1)), []);
  const handleAbacusUndo = useCallback(() => abacusRef.current?.undo(), []);
  const handleAbacusRedo = useCallback(() => abacusRef.current?.redo(), []);
  const handleAnnotationUndo = useCallback(() => annotationRef.current?.undo(), []);
  const handleAnnotationRedo = useCallback(() => annotationRef.current?.redo(), []);
  const handleAnnotationHistoryChange = useCallback((canUndo: boolean, canRedo: boolean) => {
    setAnnotationHistory({ canUndo, canRedo });
  }, []);
  // Ctrl+Z/Ctrl+Y (and the toolbar's own Undo/Redo buttons) are scoped to
  // whichever history is actually relevant right now: while a pencil/text
  // tool is selected, they undo/redo annotations only, leaving bead moves
  // untouched — and vice versa once you're back to "no tool" and moving
  // beads. This is what "focus only on the sequence of annotation" means in
  // practice: the mode you're actively in decides which stack gets it.
  const annotating = annotationMode !== 'none';
  const effectiveCanUndo = annotating ? annotationHistory.canUndo : history.canUndo;
  const effectiveCanRedo = annotating ? annotationHistory.canRedo : history.canRedo;
  const handleUndo = annotating ? handleAnnotationUndo : handleAbacusUndo;
  const handleRedo = annotating ? handleAnnotationRedo : handleAbacusRedo;
  const handleToggleMute = useCallback(() => setMuted((m) => !m), []);
  const handleBackgroundChange = useCallback((dataUrl: string | null) => {
    setBgImage(dataUrl);
    try {
      // '' (not removeItem) marks an explicit removal as its own persisted
      // state — see the bgImage state comment above for why that's distinct
      // from an absent key (never touched -> DEFAULT_BG_IMAGE).
      localStorage.setItem('abacus-bg-image', dataUrl ?? '');
    } catch {
      // localStorage can throw (quota exceeded, private context) — the
      // background still applies for this session, it just won't persist.
    }
  }, []);
  const handleHistoryChange = useCallback((canUndo: boolean, canRedo: boolean) => {
    setHistory({ canUndo, canRedo });
  }, []);
  const handleColorsChange = useCallback((next: AbacusColors) => {
    setColors(next);
    try {
      localStorage.setItem('abacus-colors', JSON.stringify(next));
    } catch {
      // localStorage can throw (quota exceeded, private context) — the
      // colors still apply for this session, they just won't persist.
    }
  }, []);
  const handleColorsReset = useCallback(() => {
    setColors(DEFAULT_ABACUS_COLORS);
    try {
      localStorage.removeItem('abacus-colors');
    } catch {
      // see handleColorsChange
    }
  }, []);
  const handleAnnotationColorChange = useCallback((next: string) => {
    setAnnotationColor(next);
    try {
      localStorage.setItem('abacus-annotation-color', next);
    } catch {
      // see handleColorsChange
    }
  }, []);
  const handleClearAnnotations = useCallback(() => annotationRef.current?.clear(), []);

  // While a tool is active, the annotation layer covers the whole window
  // (including the drag strip) to catch clicks anywhere — Escape is the
  // quick way back to 'none' so dragging/closing the window works again
  // without having to reach for the toolbar. Ignored while typing into a
  // text box, so it dismisses the box's own focus (via its blur handler)
  // instead of yanking the tool out from under whatever's being written.
  useEffect(() => {
    if (annotationMode === 'none') return;
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
      if (e.key === 'Escape') setAnnotationMode('none');
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [annotationMode]);

  useKeyboardShortcuts({
    onReset: handleReset,
    onClose: handleClose,
    onUndo: handleUndo,
    onRedo: handleRedo,
  });

  return (
    <div
      className="app"
      style={
        bgImage
          ? { backgroundImage: `url(${bgImage})`, backgroundSize: 'cover', backgroundPosition: 'center' }
          : undefined
      }
    >
      <div className="drag-strip" data-tauri-drag-region />
      <main className="stage">
        <div className="abacus-wrap" ref={wrapRef}>
          <AbacusCanvas
            ref={abacusRef}
            numRods={rodCount}
            scale={deriveScale(scaleFactor)}
            muted={muted}
            onHistoryChange={handleHistoryChange}
            colors={colors}
          />
        </div>
      </main>
      <SettingsPanel
        rodCount={rodCount}
        minRods={MIN_RODS}
        maxRods={MAX_RODS}
        onAddRod={handleAddRod}
        onRemoveRod={handleRemoveRod}
        canUndo={effectiveCanUndo}
        canRedo={effectiveCanRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        muted={muted}
        onToggleMute={handleToggleMute}
        hasBackground={bgImage !== null}
        onBackgroundChange={handleBackgroundChange}
        colors={colors}
        onColorsChange={handleColorsChange}
        onColorsReset={handleColorsReset}
        annotationMode={annotationMode}
        onSetAnnotationMode={setAnnotationMode}
        annotationColor={annotationColor}
        onAnnotationColorChange={handleAnnotationColorChange}
        onClearAnnotations={handleClearAnnotations}
        onMinimize={handleMinimize}
        onClose={handleClose}
      />
      <AnnotationLayer
        ref={annotationRef}
        mode={annotationMode}
        color={annotationColor}
        onHistoryChange={handleAnnotationHistoryChange}
      />
      <ResizeHandles />
    </div>
  );
}
