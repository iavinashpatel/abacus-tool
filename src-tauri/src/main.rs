// Suppress the console window on release Windows builds — this is a GUI
// tool, not a CLI, so no terminal should pop up alongside it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    abacus_coach_lib::run();
}
