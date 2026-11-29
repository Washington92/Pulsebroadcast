//! JSON-lines command loop for the isolated libobs worker process.
//! stdout is reserved exclusively for protocol responses; diagnostics belong on stderr.
use std::io::{self, BufRead, BufWriter, Write};

use crate::{
    libobs_runtime::LibobsRuntime,
    libobs_sidecar::{EngineRequest, EngineResponse},
};

fn handle_request(runtime: &LibobsRuntime, request: EngineRequest) -> (EngineResponse, bool) {
    let should_exit = matches!(&request, EngineRequest::Shutdown);
    let result = match request {
        EngineRequest::Start { path } => runtime.start(path),
        EngineRequest::Stop | EngineRequest::Shutdown => runtime.stop(),
        EngineRequest::Status => runtime.status(),
    };
    (EngineResponse::from_result(result), should_exit)
}

pub fn run() {
    let runtime = LibobsRuntime::default();
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut output = BufWriter::new(stdout.lock());

    for line in stdin.lock().lines() {
        let line = match line {
            Ok(value) => value,
            Err(_) => break,
        };
        let request = match serde_json::from_str::<EngineRequest>(&line) {
            Ok(value) => value,
            Err(error) => {
                let response = EngineResponse {
                    ok: false,
                    status: None,
                    error: Some(format!("Comando IPC inválido: {error}")),
                };
                if write_response(&mut output, &response).is_err() { break; }
                continue;
            }
        };

        let (response, should_exit) = handle_request(&runtime, request);
        if write_response(&mut output, &response).is_err() { break; }
        if should_exit { break; }
    }
}

fn write_response(output: &mut impl Write, response: &EngineResponse) -> io::Result<()> {
    let payload = serde_json::to_vec(response)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    output.write_all(&payload)?;
    output.write_all(b"\n")?;
    output.flush()
}

#[cfg(test)]
mod tests {
    use super::handle_request;
    use crate::{
        libobs_runtime::LibobsRuntime,
        libobs_sidecar::EngineRequest,
    };

    #[test]
    fn status_request_uses_json_lines_protocol() {
        let request: EngineRequest = serde_json::from_str(r#"{"command":"status"}"#).unwrap();
        let encoded = serde_json::to_string(&request).unwrap();
        assert_eq!(encoded, r#"{"command":"status"}"#);
    }

    #[test]
    fn unknown_commands_are_rejected() {
        assert!(serde_json::from_str::<EngineRequest>(r#"{"command":"render_frame"}"#).is_err());
    }

    #[test]
    fn status_and_stop_are_safe_before_libobs_initialization() {
        let runtime = LibobsRuntime::default();
        let (status, should_exit) = handle_request(&runtime, EngineRequest::Status);
        assert!(status.ok);
        assert!(!status.status.unwrap().initialized);
        assert!(!should_exit);

        let (stopped, should_exit) = handle_request(&runtime, EngineRequest::Stop);
        assert!(stopped.ok);
        assert!(!stopped.status.unwrap().initialized);
        assert!(!should_exit);
    }

    #[test]
    fn shutdown_stops_runtime_and_requests_worker_exit() {
        let runtime = LibobsRuntime::default();
        let (response, should_exit) = handle_request(&runtime, EngineRequest::Shutdown);
        assert!(response.ok);
        assert!(!response.status.unwrap().initialized);
        assert!(should_exit);
    }
}
