// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `--unlock-service`, `--unlock-agent` and `--unlock-setup` (unlock.rs) run without the app.
    if let Some(code) = bev_lib::unlock_entry() {
        std::process::exit(code);
    }
    bev_lib::run();
}
