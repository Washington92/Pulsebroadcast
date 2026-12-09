//! Parent-side manager for the isolated libobs worker process.
//! The worker is the same wMix executable started with --wmix-engine-sidecar.
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{mpsc::{self, Receiver, RecvTimeoutError}, Mutex},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use crate::libobs_runtime::LibobsRuntimeStatus;

const SIDECAR_ARGUMENT: &str = "--wmix-engine-sidecar";
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(30);
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "command", rename_all = "snake_case")]
pub(crate) enum EngineRequest {
    Start { path: String },
    Stop,
    Status,
    Shutdown,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct EngineResponse {
    pub(crate) ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) status: Option<LibobsRuntimeStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<String>,
}

impl EngineResponse {
    // A command rejection is recoverable; a malformed response invalidates the session.
    fn into_status(self) -> Result<Result<LibobsRuntimeStatus, String>, String> {
        match (self.ok, self.status, self.error) {
            (true, Some(status), None) => Ok(Ok(status)),
            (false, None, Some(error)) => Ok(Err(error)),
            _ => Err("Resposta IPC inconsistente do wMix Engine.".into()),
        }
    }

    pub(crate) fn from_result(result: Result<LibobsRuntimeStatus, String>) -> Self {
        match result {
            Ok(status) => Self { ok: true, status: Some(status), error: None },
            Err(error) => Self { ok: false, status: None, error: Some(error) },
        }
    }
}

struct SidecarProcess {
    child: Child,
    stdin: ChildStdin,
    responses: Receiver<Result<EngineResponse, String>>,
    transport_failed: bool,
}

impl SidecarProcess {
    fn spawn() -> Result<Self, String> {
        let executable = std::env::current_exe()
            .map_err(|error| format!("Não foi possível localizar o executável wMix: {error}"))?;
        let mut child = Command::new(executable)
            .arg(SIDECAR_ARGUMENT)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("Não foi possível iniciar o processo wMix Engine: {error}"))?;

        let stdin = match child.stdin.take() {
            Some(value) => value,
            None => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("O processo wMix Engine não abriu o canal de entrada.".into());
            }
        };
        let stdout = match child.stdout.take() {
            Some(value) => value,
            None => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("O processo wMix Engine não abriu o canal de resposta.".into());
            }
        };

        let (sender, responses) = mpsc::channel();
        if let Err(error) = thread::Builder::new()
            .name("wmix-engine-ipc-reader".into())
            .spawn(move || read_responses(stdout, sender))
        {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("Não foi possível iniciar o leitor IPC do motor: {error}"));
        }

        Ok(Self { child, stdin, responses, transport_failed: false })
    }

    fn request(&mut self, request: &EngineRequest) -> Result<LibobsRuntimeStatus, String> {
        let payload = serde_json::to_vec(request)
            .map_err(|error| format!("Falha ao serializar comando do motor: {error}"))?;
        if let Err(error) = self.stdin.write_all(&payload)
            .and_then(|_| self.stdin.write_all(b"\n"))
            .and_then(|_| self.stdin.flush())
        {
            self.transport_failed = true;
            self.terminate();
            return Err(format!("Falha ao enviar comando ao wMix Engine: {error}"));
        }

        let response = match self.responses.recv_timeout(RESPONSE_TIMEOUT) {
            Ok(Ok(response)) => response,
            Ok(Err(error)) => {
                self.transport_failed = true;
                self.terminate();
                return Err(error);
            }
            Err(RecvTimeoutError::Timeout) => {
                self.transport_failed = true;
                self.terminate();
                return Err("Tempo limite aguardando resposta do wMix Engine (30 s).".into());
            }
            Err(RecvTimeoutError::Disconnected) => {
                self.transport_failed = true;
                self.terminate();
                return Err("O processo wMix Engine encerrou o canal IPC.".into());
            }
        };

        match response.into_status() {
            Ok(result) => result,
            Err(error) => {
                self.transport_failed = true;
                self.terminate();
                Err(error)
            }
        }
    }

    fn terminate(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }

    fn shutdown(&mut self) {
        if self.transport_failed {
            self.terminate();
            return;
        }
        if let Ok(payload) = serde_json::to_vec(&EngineRequest::Shutdown) {
            let _ = self.stdin.write_all(&payload);
            let _ = self.stdin.write_all(b"\n");
            let _ = self.stdin.flush();
        }

        let deadline = Instant::now() + SHUTDOWN_TIMEOUT;
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
                _ => break,
            }
        }
        self.terminate();
    }
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn read_responses(stdout: ChildStdout, sender: mpsc::Sender<Result<EngineResponse, String>>) {
    let mut reader = BufReader::new(stdout);
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) => {
                let _ = sender.send(Err("O processo wMix Engine fechou a saída IPC.".into()));
                break;
            }
            Ok(_) => match serde_json::from_str::<EngineResponse>(line.trim_end()) {
                Ok(response) => {
                    if sender.send(Ok(response)).is_err() { break; }
                }
                Err(error) => {
                    let _ = sender.send(Err(format!("Resposta IPC inválida do wMix Engine: {error}")));
                    break;
                }
            },
            Err(error) => {
                let _ = sender.send(Err(format!("Falha lendo resposta IPC do wMix Engine: {error}")));
                break;
            }
        }
    }
}

#[derive(Default)]
pub struct LibobsSidecar {
    process: Mutex<Option<SidecarProcess>>,
}

impl LibobsSidecar {
    fn request(&self, request: EngineRequest, start_if_missing: bool) -> Result<LibobsRuntimeStatus, String> {
        let mut process = self.process.lock().map_err(|_| "Estado do wMix Engine indisponível")?;
        if process.is_none() {
            if !start_if_missing {
                return Ok(LibobsRuntimeStatus::stopped());
            }
            *process = Some(SidecarProcess::spawn()?);
        }

        let result = process.as_mut()
            .expect("sidecar iniciado")
            .request(&request);
        if process.as_ref().is_some_and(|sidecar| sidecar.transport_failed) {
            process.take();
        }
        result
    }

    pub fn start(&self, path: String) -> Result<LibobsRuntimeStatus, String> {
        self.request(EngineRequest::Start { path }, true)
    }

    pub fn stop(&self) -> Result<LibobsRuntimeStatus, String> {
        self.request(EngineRequest::Stop, false)
    }

    pub fn status(&self) -> Result<LibobsRuntimeStatus, String> {
        self.request(EngineRequest::Status, false)
    }
}

#[tauri::command]
pub fn start_libobs(runtime: tauri::State<'_, LibobsSidecar>, path: String) -> Result<LibobsRuntimeStatus, String> {
    runtime.start(path)
}

#[tauri::command]
pub fn stop_libobs(runtime: tauri::State<'_, LibobsSidecar>) -> Result<LibobsRuntimeStatus, String> {
    runtime.stop()
}

#[tauri::command]
pub fn libobs_status(runtime: tauri::State<'_, LibobsSidecar>) -> Result<LibobsRuntimeStatus, String> {
    runtime.status()
}

#[cfg(test)]
mod tests {
    use super::{EngineResponse, LibobsSidecar};
    use crate::libobs_runtime::LibobsRuntimeStatus;

    #[test]
    fn malformed_response_invalidates_transport() {
        for response in [
            EngineResponse { ok: true, status: None, error: None },
            EngineResponse { ok: false, status: None, error: None },
            EngineResponse { ok: true, status: Some(LibobsRuntimeStatus::stopped()), error: Some("unexpected".into()) },
            EngineResponse { ok: false, status: Some(LibobsRuntimeStatus::stopped()), error: Some("unexpected".into()) },
        ] {
            assert!(response.into_status().is_err());
        }
    }

    #[test]
    fn valid_command_rejection_is_recoverable() {
        let response = EngineResponse::from_result(Err("rejected".into()));
        assert!(matches!(response.into_status(), Ok(Err(error)) if error == "rejected"));
    }

    #[test]
    fn valid_status_response_is_accepted() {
        let response = EngineResponse::from_result(Ok(LibobsRuntimeStatus::stopped()));
        assert!(matches!(response.into_status(), Ok(Ok(status)) if !status.initialized));
    }

    #[test]
    fn status_does_not_spawn_worker_before_initialization() {
        let sidecar = LibobsSidecar::default();
        let status = sidecar.status().unwrap();
        assert!(!status.initialized);
        assert!(!status.video_ready);
        assert!(sidecar.process.lock().unwrap().is_none());
    }

    #[test]
    fn stopping_without_a_worker_is_idempotent() {
        let sidecar = LibobsSidecar::default();
        let first = sidecar.stop().unwrap();
        let second = sidecar.stop().unwrap();
        assert!(!first.initialized);
        assert!(!second.initialized);
        assert!(sidecar.process.lock().unwrap().is_none());
    }
}
