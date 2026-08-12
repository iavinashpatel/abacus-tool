# Abacus Coach

A borderless, draggable, resizable, always-on-top floating Soroban abacus —
built for recording educational abacus/mental-math videos on Windows. Drop it
on top of any screen recorder, camera app, or slide deck and use it like a
real abacus while you teach.

## Features

- Floating, frameless window — drag it anywhere, resize it to fit your frame
- Always-on-top so it stays visible over other apps while you record
- 5–21 rod boards, with undo/redo history
- Optional custom background image behind the abacus (transparent by default)
- Customizable frame / rod / bead colors
- 100% offline — no account, no backend, no analytics, no network calls at all

## Download

Grab the latest Windows installer from the
[Releases page](../../releases/latest) (`Abacus Coach_x.y.z_x64-setup.exe`).

> **Note:** the installer isn't code-signed yet, so Windows SmartScreen may
> show an "unrecognized publisher" warning on first run. Click
> **More info → Run anyway** to proceed.

## Development

```bash
npm install
npm run tauri dev
```

## Building

```bash
npm run build          # type-check + bundle the frontend
npx tauri build         # produce the Windows installer (NSIS + MSI)
```

Built installers land in `src-tauri/target/release/bundle/`.

## Tech stack

Tauri 2 + React 19 + TypeScript + Vite.

## License

[MIT](LICENSE)
