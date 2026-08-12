// Application entry point (shared between the desktop binary and any
// future mobile target, per Tauri 2 convention).
//
// The only native behaviour this app needs beyond what tauri.conf.json's
// window config already provides (borderless, resizable, always-on-top)
// is remembering window position across launches — handled entirely by
// tauri-plugin-window-state, no custom Rust logic required.
//
// State is restricted to POSITION only (not SIZE): the frontend actively
// auto-fits the window to the abacus's content on every launch and every
// rod-count change (see App.tsx). If this plugin also restored a saved
// SIZE, it could win that race and leave the window sized to some old,
// possibly much larger, geometry — e.g. from a one-off manual resize done
// while testing — showing up as a band of empty space around the tool
// that no amount of auto-fit logic could ever override, since the plugin
// re-applies its saved size on every launch. Position alone (keep the
// window wherever it was last dragged to) doesn't fight that.
use tauri_plugin_window_state::StateFlags;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::POSITION)
                .build(),
        )
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
