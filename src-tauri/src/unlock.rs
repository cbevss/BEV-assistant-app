//! Unlocking this PC from the phone.
//!
//! The Windows lock screen is a protected desktop ("Winlogon") that apps can't
//! type into, BEV included. So unlocking needs a small helper that runs as the
//! system account, like remote-desktop tools do:
//!
//! * The user turns it on once in BEV (one admin prompt). That copies BEV into
//!   Program Files (only admins can change it there) and registers the
//!   "BevUnlock" service, which runs this same program with `--unlock-service`.
//! * The service listens on a local named pipe. Only signed-in users on this PC
//!   can open it, and only a request from the session at the screen is taken.
//! * For each request the service starts `--unlock-agent` as the system account
//!   in that session, on the lock screen's desktop, and hands it the password
//!   on its standard input. The agent wakes the lock screen, types the
//!   password and presses Enter, then reports whether the PC unlocked.
//!
//! The helper only types when the PC is locked, only letters, digits and
//! symbols (never shortcuts), and at most a few times a minute. It doesn't know
//! the password: BEV keeps it in the Windows Credential Manager and sends it
//! with each request. The password never goes to the web page or the AI.

use crate::error::{BevError, BevResult};
use serde::Serialize;

/// The password's name in the Credential Manager. `secrets.rs` refuses it, so
/// the web page can't read or change it through the general secret commands.
pub const PASSWORD_SECRET: &str = "pc_password";
const KEYRING_SERVICE: &str = "com.cbevss.bev";
#[cfg_attr(not(windows), allow(dead_code))]
const SERVICE_NAME: &str = "BevUnlock";
#[cfg_attr(not(windows), allow(dead_code))]
const PIPE: &str = r"\\.\pipe\bev-unlock";
const MAX_PASSWORD: usize = 256;

/// What the helper reports back (one byte on the pipe, or the agent's exit code).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(windows), allow(dead_code))]
#[repr(u8)]
enum Outcome {
    Unlocked = 0,
    NotLocked = 1,
    StillLocked = 2,
    Busy = 3,
    Failed = 4,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Outcome {
    fn from_code(c: u32) -> Outcome {
        match c {
            0 => Outcome::Unlocked,
            1 => Outcome::NotLocked,
            2 => Outcome::StillLocked,
            3 => Outcome::Busy,
            _ => Outcome::Failed,
        }
    }
    fn word(self) -> &'static str {
        match self {
            Outcome::Unlocked => "unlocked",
            Outcome::NotLocked => "not_locked",
            Outcome::StillLocked => "still_locked",
            Outcome::Busy => "busy",
            Outcome::Failed => "failed",
        }
    }
}

/// Is this the reserved secret name? (Used by `secrets.rs`.)
pub fn is_reserved(name: &str) -> bool {
    name.trim().eq_ignore_ascii_case(PASSWORD_SECRET)
}

/// Pure: a password the helper can type. Control characters (Enter, Tab and
/// the like) are refused: the helper presses Enter itself.
pub fn check_password(p: &str) -> Result<(), &'static str> {
    if p.is_empty() {
        return Err("The password is empty.");
    }
    if p.chars().count() > MAX_PASSWORD {
        return Err("That password is too long (256 characters at most).");
    }
    if p.chars().any(|c| c.is_control()) {
        return Err("The password can't contain Enter, Tab or other control keys.");
    }
    Ok(())
}

fn entry() -> BevResult<keyring::Entry> {
    Ok(keyring::Entry::new(KEYRING_SERVICE, PASSWORD_SECRET)?)
}

fn saved_password() -> BevResult<Option<String>> {
    match entry()?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Save the PC password (Windows Credential Manager). Never returned to the page.
#[tauri::command]
pub fn pc_password_set(value: String) -> BevResult<()> {
    check_password(&value).map_err(|e| BevError::Invalid(e.into()))?;
    entry()?.set_password(&value)?;
    Ok(())
}

#[tauri::command]
pub fn pc_password_has() -> BevResult<bool> {
    Ok(saved_password()?.is_some())
}

#[tauri::command]
pub fn pc_password_forget() -> BevResult<()> {
    match entry()?.delete_credential() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

#[derive(Serialize)]
pub struct HelperStatus {
    pub supported: bool,
    pub installed: bool,
    pub running: bool,
}

#[tauri::command]
pub fn unlock_helper_status() -> HelperStatus {
    #[cfg(windows)]
    {
        let (installed, running) = win::service_state();
        HelperStatus { supported: true, installed, running }
    }
    #[cfg(not(windows))]
    HelperStatus { supported: false, installed: false, running: false }
}

/// Install (or update) the helper. Shows one admin prompt.
#[tauri::command]
pub async fn unlock_helper_install() -> BevResult<()> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(|| win::elevate("install")).await.map_err(|e| BevError::Os(e.to_string()))?;
    #[cfg(not(windows))]
    Err(BevError::Unsupported("unlocking from the phone works on Windows only".into()))
}

/// Remove the helper. Shows one admin prompt.
#[tauri::command]
pub async fn unlock_helper_remove() -> BevResult<()> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(|| win::elevate("remove")).await.map_err(|e| BevError::Os(e.to_string()))?;
    #[cfg(not(windows))]
    Err(BevError::Unsupported("unlocking from the phone works on Windows only".into()))
}

/// Unlock the PC with the saved password. Answers one word: unlocked,
/// not_locked, still_locked, busy, no_password, no_helper or failed.
#[tauri::command]
pub async fn unlock_pc() -> BevResult<String> {
    #[cfg(windows)]
    {
        let Some(pw) = saved_password()? else { return Ok("no_password".into()) };
        return tauri::async_runtime::spawn_blocking(move || win::request(pw)).await.map_err(|e| BevError::Os(e.to_string()));
    }
    #[cfg(not(windows))]
    Err(BevError::Unsupported("unlocking from the phone works on Windows only".into()))
}

/// Called first thing in `main`: runs the helper's own modes and returns their
/// exit code, or None to start BEV normally.
pub fn entry_point() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    #[cfg(windows)]
    match args.first().map(String::as_str) {
        Some("--unlock-service") => return Some(win::run_service()),
        Some("--unlock-agent") => return Some(win::agent() as i32),
        Some("--unlock-setup") => return Some(win::setup(args.get(1).map(String::as_str).unwrap_or(""))),
        _ => {}
    }
    let _ = args;
    None
}

/// Overwrite a secret's bytes before they're freed (best effort).
#[cfg_attr(not(windows), allow(dead_code))]
fn wipe(buf: &mut [u8]) {
    for b in buf.iter_mut() {
        // SAFETY: a valid, aligned &mut u8.
        unsafe { std::ptr::write_volatile(b, 0) };
    }
}

/// Pure: may another unlock start now? At most `MAX` in `WINDOW`, and one at a time.
#[derive(Default)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Limiter {
    recent: Vec<std::time::Instant>,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Limiter {
    const MAX: usize = 4;
    const WINDOW: std::time::Duration = std::time::Duration::from_secs(60);
    fn allow(&mut self, now: std::time::Instant) -> bool {
        self.recent.retain(|t| now.duration_since(*t) < Self::WINDOW);
        if self.recent.len() >= Self::MAX {
            return false;
        }
        self.recent.push(now);
        true
    }
}

#[cfg(windows)]
mod win {
    use super::{wipe, Limiter, Outcome, MAX_PASSWORD, PIPE, SERVICE_NAME};
    use crate::error::{BevError, BevResult};
    use std::ffi::c_void;
    use std::fs::File;
    use std::io::{Read, Write};
    use std::os::windows::io::FromRawHandle;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
    use std::thread::sleep;
    use std::time::{Duration, Instant};
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, LocalFree, SetHandleInformation, HANDLE, HANDLE_FLAGS, HANDLE_FLAG_INHERIT, HLOCAL, INVALID_HANDLE_VALUE};
    use windows::Win32::Security::Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
    use windows::Win32::Security::{DuplicateTokenEx, SecurityImpersonation, SetTokenInformation, TokenPrimary, TokenSessionId, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_ALL_ACCESS};
    use windows::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
    use windows::Win32::System::Pipes::{ConnectNamedPipe, CreateNamedPipeW, CreatePipe, DisconnectNamedPipe, GetNamedPipeClientSessionId, PIPE_READMODE_MESSAGE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_MESSAGE, PIPE_WAIT};
    use windows::Win32::System::RemoteDesktop::WTSGetActiveConsoleSessionId;
    use windows::Win32::System::Services::*;
    use windows::Win32::System::StationsAndDesktops::{CloseDesktop, GetUserObjectInformationW, OpenInputDesktop, SetThreadDesktop, DESKTOP_ACCESS_FLAGS, DESKTOP_CONTROL_FLAGS, HDESK, UOI_NAME};
    use windows::Win32::System::Threading::{
        CreateProcessAsUserW, GetCurrentProcess, GetExitCodeProcess, OpenProcessToken, TerminateProcess, WaitForSingleObject, CREATE_NO_WINDOW, PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOW,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        MapVirtualKeyW, SendInput, VkKeyScanW, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MAPVK_VK_TO_VSC, VIRTUAL_KEY, VK_CONTROL,
        VK_RETURN, VK_SHIFT,
    };
    use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SEE_MASK_NO_CONSOLE, SHELLEXECUTEINFOW};
    use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    // ---------------------------------------------------------------- setup

    /// Where the helper lives: Program Files, which only admins can change.
    fn helper_dir() -> PathBuf {
        let base = std::env::var_os("ProgramW6432").or_else(|| std::env::var_os("ProgramFiles")).map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
        base.join("BEV Unlock")
    }

    /// From BEV (not elevated): run this program again as admin for one step.
    pub fn elevate(step: &str) -> BevResult<()> {
        let exe = std::env::current_exe()?;
        let file = wide(&exe.to_string_lossy());
        let params = wide(&format!("--unlock-setup {step}"));
        let verb = wide("runas");
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NO_CONSOLE,
            lpVerb: PCWSTR(verb.as_ptr()),
            lpFile: PCWSTR(file.as_ptr()),
            lpParameters: PCWSTR(params.as_ptr()),
            nShow: SW_HIDE.0,
            ..Default::default()
        };
        // SAFETY: every pointer in `info` outlives the call.
        unsafe { ShellExecuteExW(&mut info) }.map_err(|e| {
            if e.code().0 as u32 == 0x800704C7 {
                BevError::Os("You said no to the admin prompt, so nothing changed.".into())
            } else {
                BevError::Os(format!("Windows couldn't start the setup: {}", e.message()))
            }
        })?;
        if info.hProcess.is_invalid() {
            return Err(BevError::Os("The setup didn't start.".into()));
        }
        let mut code = 1u32;
        // SAFETY: hProcess is a live process handle we own.
        unsafe {
            WaitForSingleObject(info.hProcess, 120_000);
            let _ = GetExitCodeProcess(info.hProcess, &mut code);
            let _ = CloseHandle(info.hProcess);
        }
        match code {
            0 => Ok(()),
            2 => Err(BevError::Os("Couldn't copy BEV into Program Files.".into())),
            3 => Err(BevError::Os("Windows wouldn't register the unlock helper.".into())),
            4 => Err(BevError::Os("The unlock helper was registered but wouldn't start.".into())),
            _ => Err(BevError::Os(format!("The setup stopped with code {code}."))),
        }
    }

    struct Sc(SC_HANDLE);
    impl Drop for Sc {
        fn drop(&mut self) {
            // SAFETY: a handle from OpenSCManagerW/OpenServiceW/CreateServiceW.
            unsafe {
                let _ = CloseServiceHandle(self.0);
            }
        }
    }

    fn stop_and_delete(scm: &Sc, name: &[u16]) {
        // SAFETY: valid manager handle and a NUL-terminated name.
        unsafe {
            if let Ok(s) = OpenServiceW(scm.0, PCWSTR(name.as_ptr()), SERVICE_ALL_ACCESS) {
                let s = Sc(s);
                let mut st = SERVICE_STATUS::default();
                let _ = ControlService(s.0, SERVICE_CONTROL_STOP, &mut st);
                for _ in 0..40 {
                    if QueryServiceStatus(s.0, &mut st).is_err() || st.dwCurrentState == SERVICE_STOPPED {
                        break;
                    }
                    sleep(Duration::from_millis(150));
                }
                let _ = DeleteService(s.0);
            }
        }
    }

    /// Runs elevated. Exit codes match `elevate`.
    pub fn setup(step: &str) -> i32 {
        let name = wide(SERVICE_NAME);
        // SAFETY: plain Win32 calls with owned, NUL-terminated strings.
        let scm = match unsafe { OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_ALL_ACCESS) } {
            Ok(h) => Sc(h),
            Err(_) => return 3,
        };
        stop_and_delete(&scm, &name);
        // DeleteService only marks it: wait for it to go before making it again.
        sleep(Duration::from_millis(600));
        let dir = helper_dir();
        let target = dir.join("bev-unlock.exe");
        if step == "remove" {
            let _ = std::fs::remove_file(&target);
            let _ = std::fs::remove_dir(&dir);
            return 0;
        }
        if step != "install" {
            return 1;
        }
        let Ok(me) = std::env::current_exe() else { return 2 };
        if std::fs::create_dir_all(&dir).is_err() || std::fs::copy(&me, &target).is_err() {
            return 2;
        }
        let bin = wide(&format!("\"{}\" --unlock-service", target.display()));
        let display = wide("BEV phone unlock");
        // SAFETY: as above.
        let svc = match unsafe {
            CreateServiceW(
                scm.0,
                PCWSTR(name.as_ptr()),
                PCWSTR(display.as_ptr()),
                SERVICE_ALL_ACCESS,
                SERVICE_WIN32_OWN_PROCESS,
                SERVICE_AUTO_START,
                SERVICE_ERROR_NORMAL,
                PCWSTR(bin.as_ptr()),
                PCWSTR::null(),
                None,
                PCWSTR::null(),
                PCWSTR::null(),
                PCWSTR::null(),
            )
        } {
            Ok(h) => Sc(h),
            Err(_) => return 3,
        };
        // SAFETY: a service handle we just created.
        if unsafe { StartServiceW(svc.0, None) }.is_err() {
            return 4;
        }
        0
    }

    /// (installed, running)
    pub fn service_state() -> (bool, bool) {
        let name = wide(SERVICE_NAME);
        // SAFETY: read-only queries with owned strings.
        unsafe {
            let Ok(scm) = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT) else { return (false, false) };
            let scm = Sc(scm);
            let Ok(s) = OpenServiceW(scm.0, PCWSTR(name.as_ptr()), SERVICE_QUERY_STATUS) else { return (false, false) };
            let s = Sc(s);
            let mut st = SERVICE_STATUS::default();
            let running = QueryServiceStatus(s.0, &mut st).is_ok() && st.dwCurrentState == SERVICE_RUNNING;
            (true, running)
        }
    }

    // --------------------------------------------------------------- client

    /// From BEV: ask the helper to unlock. Answers one word (see `unlock_pc`).
    pub fn request(pw: String) -> String {
        let mut bytes = pw.into_bytes();
        let out = (|| {
            let mut pipe = match std::fs::OpenOptions::new().read(true).write(true).open(PIPE) {
                Ok(p) => p,
                Err(_) => return "no_helper".to_string(),
            };
            if pipe.write_all(&bytes).is_err() {
                return Outcome::Failed.word().into();
            }
            let mut b = [0u8; 1];
            match pipe.read(&mut b) {
                Ok(1) => Outcome::from_code(b[0] as u32).word().into(),
                _ => Outcome::Failed.word().into(),
            }
        })();
        wipe(&mut bytes);
        out
    }

    // -------------------------------------------------------------- service

    static STATUS: AtomicIsize = AtomicIsize::new(0);
    static STOP: AtomicBool = AtomicBool::new(false);

    fn set_state(state: SERVICE_STATUS_CURRENT_STATE) {
        let h = STATUS.load(Ordering::SeqCst);
        if h == 0 {
            return;
        }
        let st = SERVICE_STATUS {
            dwServiceType: SERVICE_WIN32_OWN_PROCESS,
            dwCurrentState: state,
            dwControlsAccepted: if state == SERVICE_RUNNING { SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN } else { 0 },
            dwWaitHint: 3000,
            ..Default::default()
        };
        // SAFETY: the handle came from RegisterServiceCtrlHandlerExW.
        unsafe {
            let _ = SetServiceStatus(SERVICE_STATUS_HANDLE(h as *mut c_void), &st);
        }
    }

    unsafe extern "system" fn handler(ctrl: u32, _t: u32, _d: *mut c_void, _c: *mut c_void) -> u32 {
        if ctrl == SERVICE_CONTROL_STOP || ctrl == SERVICE_CONTROL_SHUTDOWN {
            STOP.store(true, Ordering::SeqCst);
            set_state(SERVICE_STOP_PENDING);
            // Wake the pipe so the loop sees STOP.
            let _ = std::fs::OpenOptions::new().read(true).write(true).open(PIPE);
        }
        0
    }

    unsafe extern "system" fn service_main(_argc: u32, _argv: *mut PWSTR) {
        let name = wide(SERVICE_NAME);
        let Ok(h) = RegisterServiceCtrlHandlerExW(PCWSTR(name.as_ptr()), Some(handler), None) else { return };
        STATUS.store(h.0 as isize, Ordering::SeqCst);
        set_state(SERVICE_RUNNING);
        serve();
        set_state(SERVICE_STOPPED);
    }

    pub fn run_service() -> i32 {
        let name = wide(SERVICE_NAME);
        let table = [
            SERVICE_TABLE_ENTRYW { lpServiceName: PWSTR(name.as_ptr() as *mut u16), lpServiceProc: Some(service_main) },
            SERVICE_TABLE_ENTRYW::default(),
        ];
        // SAFETY: the table lives until the dispatcher returns.
        match unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) } {
            Ok(()) => 0,
            Err(_) => 1,
        }
    }

    /// The pipe's access: the system account fully, signed-in (interactive)
    /// users read and write, nobody else, and nobody over the network.
    fn pipe_security() -> Option<(SECURITY_ATTRIBUTES, PSECURITY_DESCRIPTOR)> {
        let sddl = wide("D:P(A;;GA;;;SY)(A;;GRGW;;;IU)");
        let mut sd = PSECURITY_DESCRIPTOR::default();
        // SAFETY: owned string; sd is freed with LocalFree by the caller.
        unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(PCWSTR(sddl.as_ptr()), SDDL_REVISION_1, &mut sd, None) }.ok()?;
        Some((SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd.0, bInheritHandle: false.into() }, sd))
    }

    fn serve() {
        let Some((sa, sd)) = pipe_security() else { return };
        let name = wide(PIPE);
        let mut limiter = Limiter::default();
        while !STOP.load(Ordering::SeqCst) {
            // SAFETY: owned name and attributes that outlive the call.
            let h = unsafe {
                CreateNamedPipeW(PCWSTR(name.as_ptr()), PIPE_ACCESS_DUPLEX, PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 1, 512, 1024, 0, Some(&sa))
            };
            if h.is_invalid() || h == INVALID_HANDLE_VALUE {
                sleep(Duration::from_secs(2));
                continue;
            }
            // SAFETY: a pipe handle we own; ERROR_PIPE_CONNECTED also means connected.
            let connected = unsafe { ConnectNamedPipe(h, None) }.is_ok() || std::io::Error::last_os_error().raw_os_error() == Some(535);
            if connected && !STOP.load(Ordering::SeqCst) {
                serve_one(h, &mut limiter);
            }
            // SAFETY: as above; File takes ownership and closes it.
            unsafe {
                let _ = DisconnectNamedPipe(h);
                drop(File::from_raw_handle(h.0));
            }
        }
        // SAFETY: allocated by ConvertStringSecurityDescriptorToSecurityDescriptorW.
        unsafe {
            LocalFree(HLOCAL(sd.0));
        }
    }

    fn serve_one(h: HANDLE, limiter: &mut Limiter) {
        let reply = |o: Outcome| {
            // SAFETY: borrow the handle without closing it.
            let mut f = std::mem::ManuallyDrop::new(unsafe { File::from_raw_handle(h.0) });
            let _ = f.write_all(&[o as u8]);
            let _ = f.flush();
        };
        // Only the person at the screen: the client must be in the console session.
        let mut client = u32::MAX;
        // SAFETY: a connected pipe handle and a valid out pointer.
        let console = unsafe { WTSGetActiveConsoleSessionId() };
        if unsafe { GetNamedPipeClientSessionId(h, &mut client) }.is_err() || client != console || console == u32::MAX {
            return reply(Outcome::Failed);
        }
        let mut buf = vec![0u8; MAX_PASSWORD * 4 + 4];
        let n = {
            // SAFETY: as above.
            let mut f = std::mem::ManuallyDrop::new(unsafe { File::from_raw_handle(h.0) });
            f.read(&mut buf).unwrap_or(0)
        };
        let valid = n > 0 && std::str::from_utf8(&buf[..n]).map(|s| super::check_password(s).is_ok()).unwrap_or(false);
        let out = if !valid {
            Outcome::Failed
        } else if !limiter.allow(Instant::now()) {
            Outcome::Busy
        } else {
            run_agent(console, &buf[..n])
        };
        wipe(&mut buf);
        reply(out);
    }

    /// Start `--unlock-agent` as the system account in the user's session, on
    /// the lock screen's desktop, and give it the password on standard input.
    fn run_agent(session: u32, pw: &[u8]) -> Outcome {
        // SAFETY: Win32 calls on handles we own and close; strings outlive the calls.
        unsafe {
            let mut me = HANDLE::default();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, &mut me).is_err() {
                return Outcome::Failed;
            }
            let mut tok = HANDLE::default();
            let dup = DuplicateTokenEx(me, TOKEN_ALL_ACCESS, None, SecurityImpersonation, TokenPrimary, &mut tok);
            let _ = CloseHandle(me);
            if dup.is_err() {
                return Outcome::Failed;
            }
            if SetTokenInformation(tok, TokenSessionId, &session as *const u32 as *const c_void, 4).is_err() {
                let _ = CloseHandle(tok);
                return Outcome::Failed;
            }
            let inherit = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: std::ptr::null_mut(), bInheritHandle: true.into() };
            let (mut rd, mut wr) = (HANDLE::default(), HANDLE::default());
            if CreatePipe(&mut rd, &mut wr, Some(&inherit), 4096).is_err() {
                let _ = CloseHandle(tok);
                return Outcome::Failed;
            }
            // Only the read end goes to the agent.
            let _ = SetHandleInformation(wr, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0));
            let Ok(exe) = std::env::current_exe() else {
                let _ = CloseHandle(tok);
                let _ = CloseHandle(rd);
                let _ = CloseHandle(wr);
                return Outcome::Failed;
            };
            let mut cmd = wide(&format!("\"{}\" --unlock-agent", exe.display()));
            let mut desk = wide("winsta0\\winlogon");
            let si = STARTUPINFOW {
                cb: std::mem::size_of::<STARTUPINFOW>() as u32,
                lpDesktop: PWSTR(desk.as_mut_ptr()),
                dwFlags: STARTF_USESTDHANDLES,
                hStdInput: rd,
                ..Default::default()
            };
            let mut pi = PROCESS_INFORMATION::default();
            let started = CreateProcessAsUserW(tok, PCWSTR::null(), PWSTR(cmd.as_mut_ptr()), None, None, true, CREATE_NO_WINDOW, None, PCWSTR::null(), &si, &mut pi);
            let _ = CloseHandle(rd);
            let _ = CloseHandle(tok);
            if started.is_err() {
                let _ = CloseHandle(wr);
                return Outcome::Failed;
            }
            {
                let mut w = File::from_raw_handle(wr.0);
                let _ = w.write_all(pw);
            } // closes the write end: the agent sees the end of input
            let mut code = Outcome::Failed as u32;
            if WaitForSingleObject(pi.hProcess, 30_000).0 != 0 {
                let _ = TerminateProcess(pi.hProcess, Outcome::Failed as u32);
            } else {
                let _ = GetExitCodeProcess(pi.hProcess, &mut code);
            }
            let _ = CloseHandle(pi.hThread);
            let _ = CloseHandle(pi.hProcess);
            Outcome::from_code(code)
        }
    }

    // ---------------------------------------------------------------- agent

    struct Desk(HDESK);
    impl Drop for Desk {
        fn drop(&mut self) {
            // SAFETY: a handle from OpenInputDesktop.
            unsafe {
                let _ = CloseDesktop(self.0);
            }
        }
    }

    fn input_desktop() -> Option<Desk> {
        // SAFETY: plain call; the handle is closed by Desk.
        unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_ACCESS_FLAGS(0x01FF)) }.ok().map(Desk)
    }

    fn desk_name(d: &Desk) -> String {
        let mut buf = [0u16; 64];
        let mut need = 0u32;
        // SAFETY: buffer and length match.
        let ok = unsafe { GetUserObjectInformationW(HANDLE(d.0 .0), UOI_NAME, Some(buf.as_mut_ptr() as *mut c_void), (buf.len() * 2) as u32, Some(&mut need)) }.is_ok();
        if !ok {
            return String::new();
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..end])
    }

    fn locked() -> bool {
        input_desktop().map(|d| desk_name(&d).eq_ignore_ascii_case("winlogon")).unwrap_or(false)
    }

    fn key(vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
    }

    fn send(inputs: &[INPUT]) {
        // SAFETY: a slice of initialised INPUTs.
        unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
    }

    fn tap(vk: u16) {
        // SAFETY: pure lookup.
        let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as u16;
        send(&[key(vk, scan, KEYBD_EVENT_FLAGS(0)), key(vk, scan, KEYEVENTF_KEYUP)]);
    }

    /// Type one character: as the key it's on (with Shift if needed), or as a
    /// Unicode character when it needs Ctrl or Alt on this keyboard.
    fn type_char(c: char) {
        let mut units = [0u16; 2];
        let units = c.encode_utf16(&mut units);
        if units.len() == 1 {
            // SAFETY: pure lookup.
            let r = unsafe { VkKeyScanW(units[0]) };
            if r != -1 {
                let vk = (r & 0xFF) as u16;
                let mods = ((r >> 8) & 0xFF) as u8;
                if mods & 0x06 == 0 {
                    // SAFETY: pure lookup.
                    let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as u16;
                    let shift = mods & 0x01 != 0;
                    let sscan = unsafe { MapVirtualKeyW(VK_SHIFT.0 as u32, MAPVK_VK_TO_VSC) } as u16;
                    let mut seq = Vec::with_capacity(4);
                    if shift {
                        seq.push(key(VK_SHIFT.0, sscan, KEYBD_EVENT_FLAGS(0)));
                    }
                    seq.push(key(vk, scan, KEYBD_EVENT_FLAGS(0)));
                    seq.push(key(vk, scan, KEYEVENTF_KEYUP));
                    if shift {
                        seq.push(key(VK_SHIFT.0, sscan, KEYEVENTF_KEYUP));
                    }
                    send(&seq);
                    return;
                }
            }
        }
        for &u in units.iter() {
            send(&[key(0, u, KEYEVENTF_UNICODE), key(0, u, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)]);
        }
    }

    /// Runs as the system account on the lock screen's desktop.
    pub fn agent() -> Outcome {
        let mut buf = Vec::with_capacity(MAX_PASSWORD * 4);
        let _ = std::io::stdin().take((MAX_PASSWORD * 4) as u64).read_to_end(&mut buf);
        let out = (|| {
            let Ok(pw) = std::str::from_utf8(&buf) else { return Outcome::Failed };
            if super::check_password(pw).is_err() {
                return Outcome::Failed;
            }
            let Some(d) = input_desktop() else { return Outcome::Failed };
            if !desk_name(&d).eq_ignore_ascii_case("winlogon") {
                return Outcome::NotLocked;
            }
            // SAFETY: attach this thread to the lock screen's desktop so input goes there.
            if unsafe { SetThreadDesktop(d.0) }.is_err() {
                return Outcome::Failed;
            }
            // Wake the screen and lift the lock screen picture. Ctrl types nothing.
            tap(VK_CONTROL.0);
            sleep(Duration::from_millis(700));
            tap(VK_CONTROL.0);
            sleep(Duration::from_millis(1400));
            for c in pw.chars() {
                type_char(c);
                sleep(Duration::from_millis(30));
            }
            // A PIN can sign in by itself once it's complete: only press Enter if still locked.
            sleep(Duration::from_millis(if pw.chars().all(|c| c.is_ascii_digit()) { 1500 } else { 400 }));
            if locked() {
                tap(VK_RETURN.0);
            }
            let start = Instant::now();
            while start.elapsed() < Duration::from_secs(10) {
                if !locked() {
                    return Outcome::Unlocked;
                }
                sleep(Duration::from_millis(250));
            }
            Outcome::StillLocked
        })();
        wipe(&mut buf);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn passwords() {
        assert!(check_password("").is_err());
        assert!(check_password("1234").is_ok());
        assert!(check_password("pa ss Wörd!£").is_ok());
        assert!(check_password("abc\r").is_err());
        assert!(check_password("a\tb").is_err());
        assert!(check_password(&"x".repeat(256)).is_ok());
        assert!(check_password(&"x".repeat(257)).is_err());
    }

    #[test]
    fn reserved_name() {
        assert!(is_reserved("pc_password"));
        assert!(is_reserved(" PC_Password "));
        assert!(!is_reserved("openai_key"));
    }

    #[test]
    fn limiter() {
        let mut l = Limiter::default();
        let t = Instant::now();
        for _ in 0..Limiter::MAX {
            assert!(l.allow(t));
        }
        assert!(!l.allow(t + Duration::from_secs(10)));
        assert!(l.allow(t + Duration::from_secs(61)));
    }

    #[test]
    fn outcome_words() {
        assert_eq!(Outcome::from_code(0).word(), "unlocked");
        assert_eq!(Outcome::from_code(2).word(), "still_locked");
        assert_eq!(Outcome::from_code(99).word(), "failed");
    }
}
