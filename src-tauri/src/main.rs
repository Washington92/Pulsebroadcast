#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let sidecar_mode = std::env::args_os()
        .skip(1)
        .any(|argument| argument.to_string_lossy() == "--wmix-engine-sidecar");

    if sidecar_mode {
        pulse_broadcast_lib::run_engine_sidecar();
    } else {
        pulse_broadcast_lib::run();
    }
}
