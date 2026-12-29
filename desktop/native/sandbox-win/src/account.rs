//! The sandbox account: a hidden local user that sandboxed commands run as when **Network for commands** is off, and
//! the firewall rule that blocks its network. Windows can't take a program's network away from an ordinary user's
//! process, but its firewall can block every program of one account, so an administrator makes the account and the
//! rule once (`--setup`, a Windows administrator prompt) and the helper starts offline commands as that account from
//! then on, still restricted the usual way (windows.rs). Its password is random, kept only in the user's local app
//! data, encrypted with DPAPI (readable only by this user on this computer).

use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::path::PathBuf;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::{CloseHandle, ERROR_CANCELLED, GetLastError, LocalFree, WAIT_FAILED};
use windows_sys::Win32::Security::Cryptography::{
    BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
};
use windows_sys::Win32::Security::{LookupAccountNameW, PSID, SID_NAME_USE};
use windows_sys::Win32::System::Registry::{HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RegGetValueW};
use windows_sys::Win32::System::Threading::{
    CREATE_NO_WINDOW, CreateProcessWithLogonW, GetExitCodeProcess, INFINITE, LOGON_WITH_PROFILE, PROCESS_INFORMATION, STARTUPINFOW,
    WaitForSingleObject,
};
use windows_sys::Win32::UI::Shell::{SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};

use crate::cli::sandbox_sid;

/// The account's name (at most 20 characters, Windows' limit).
pub const NAME: &str = "NeuralGTRSandbox";
const RULE_OUT: &str = "NeuralGTR.CommandSandbox.NoNetwork";
const RULE_IN: &str = "NeuralGTR.CommandSandbox.NoNetworkIn";

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn last_error(what: &str) -> String {
    // SAFETY: plain call.
    format!("{what} failed (Windows error {})", unsafe { GetLastError() })
}

fn data_dir() -> Result<PathBuf, String> {
    let base = std::env::var("LOCALAPPDATA").map_err(|_| "LOCALAPPDATA is not set".to_string())?;
    let dir = PathBuf::from(base).join("NeuralGTR");
    std::fs::create_dir_all(&dir).map_err(|e| format!("making {} failed: {e}", dir.display()))?;
    Ok(dir)
}

fn password_file() -> Result<PathBuf, String> {
    Ok(data_dir()?.join("sandbox-account"))
}

fn dpapi(data: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // SAFETY: `input` points at `data` for the call; Windows allocates `out`, freed below.
    let ok = unsafe {
        if protect {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        } else {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        }
    };
    if ok == 0 {
        return Err(last_error(if protect {
            "encrypting the sandbox account's password"
        } else {
            "reading the sandbox account's password"
        }));
    }
    // SAFETY: `out` holds cbData bytes Windows allocated.
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    // SAFETY: allocated by CryptProtectData/CryptUnprotectData.
    unsafe { LocalFree(out.pbData as _) };
    Ok(bytes)
}

/// The account's password, or None when it isn't set up (or was set up by another Windows user).
pub fn password() -> Option<String> {
    let blob = std::fs::read(password_file().ok()?).ok()?;
    String::from_utf8(dpapi(&blob, false).ok()?).ok()
}

/// The account's SID, as a buffer that holds it.
pub fn sid() -> Result<Vec<u64>, String> {
    // This computer's own account, never a domain one of the same name.
    let computer = std::env::var("COMPUTERNAME").map_err(|_| "COMPUTERNAME is not set".to_string())?;
    let name = wide(&format!("{computer}\\{NAME}"));
    let (mut sid_len, mut dom_len, mut kind): (u32, u32, SID_NAME_USE) = (0, 0, 0);
    // SAFETY: the size query, then the lookup into buffers of those sizes.
    unsafe {
        LookupAccountNameW(null(), name.as_ptr(), null_mut(), &mut sid_len, null_mut(), &mut dom_len, &mut kind);
        let mut sid = vec![0u64; (sid_len as usize).div_ceil(8).max(1)];
        let mut dom = vec![0u16; dom_len as usize + 1];
        if LookupAccountNameW(
            null(),
            name.as_ptr(),
            sid.as_mut_ptr() as PSID,
            &mut sid_len,
            dom.as_mut_ptr(),
            &mut dom_len,
            &mut kind,
        ) == 0
        {
            return Err(format!(
                "the sandbox account {NAME} is missing (Windows error {}): set up Network for commands again",
                GetLastError()
            ));
        }
        Ok(sid)
    }
}

/// Whether Windows Firewall is on for every network profile (a policy setting wins over the local one). With it off
/// the account's rule does nothing, so offline commands are refused rather than run with the network.
pub fn firewall_on() -> bool {
    let read = |key: &str| -> Option<u32> {
        let (k, v) = (wide(key), wide("EnableFirewall"));
        let mut value = 0u32;
        let mut len = size_of::<u32>() as u32;
        // SAFETY: valid strings and a DWORD-sized buffer.
        let err = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                k.as_ptr(),
                v.as_ptr(),
                RRF_RT_REG_DWORD,
                null_mut(),
                &mut value as *mut u32 as *mut c_void,
                &mut len,
            )
        };
        (err == 0).then_some(value)
    };
    [
        ("DomainProfile", "DomainProfile"),
        ("StandardProfile", "PrivateProfile"),
        ("PublicProfile", "PublicProfile"),
    ]
    .iter()
    .all(|(local, policy)| {
        read(&format!("SOFTWARE\\Policies\\Microsoft\\WindowsFirewall\\{policy}"))
            .or_else(|| {
                read(&format!(
                    "SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\{local}"
                ))
            })
            .unwrap_or(1)
            != 0
    })
}

/// Starts `app` with command line `line` as the account (signed in with its profile), and returns the process.
pub fn start_as(
    password: &str,
    app: &str,
    line: &str,
    env: *const c_void,
    cwd: Option<&str>,
    si: &STARTUPINFOW,
    flags: u32,
) -> Result<PROCESS_INFORMATION, String> {
    let (user, domain, pw, app_w) = (wide(NAME), wide("."), wide(password), wide(app));
    let mut line_w = wide(line);
    let cwd_w = cwd.map(wide);
    // SAFETY: valid strings; `si` and the environment outlive the call.
    unsafe {
        let mut pi: PROCESS_INFORMATION = zeroed();
        if CreateProcessWithLogonW(
            user.as_ptr(),
            domain.as_ptr(),
            pw.as_ptr(),
            LOGON_WITH_PROFILE,
            app_w.as_ptr(),
            line_w.as_mut_ptr(),
            flags,
            env,
            cwd_w.as_ref().map_or(null(), |c| c.as_ptr()),
            si,
            &mut pi,
        ) == 0
        {
            return Err(last_error("starting the command as the sandbox account"));
        }
        Ok(pi)
    }
}

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() {
                T[(n >> (18 - 6 * i) & 63) as usize] as char
            } else {
                '='
            });
        }
    }
    out
}

/// Runs a PowerShell script (as this process: the administrator half), with `input` on its standard input.
fn powershell(script: &str, input: &str) -> Result<(), String> {
    use std::io::Write;
    let encoded: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let mut child = std::process::Command::new(format!("{root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            &base64(&encoded),
        ])
        // A PowerShell 7 module path (pwsh sets it for its children) breaks Windows PowerShell's own modules.
        .env_remove("PSModulePath")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("starting PowerShell failed: {e}"))?;
    child
        .stdin
        .take()
        .ok_or("no PowerShell input")?
        .write_all(format!("{input}\n").as_bytes())
        .map_err(|e| format!("talking to PowerShell failed: {e}"))?;
    let out = child.wait_with_output().map_err(|e| format!("PowerShell failed: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "PowerShell failed: {}",
            powershell_error(&String::from_utf8_lossy(&out.stderr))
        ));
    }
    Ok(())
}

/// The error text of PowerShell's output, which it writes as CLIXML when its input isn't a console.
fn powershell_error(stderr: &str) -> String {
    if !stderr.starts_with("#< CLIXML") {
        return stderr.trim().to_string();
    }
    let mut out = String::new();
    for part in stderr.split("<S S=\"Error\">").skip(1) {
        out.push_str(part.split("</S>").next().unwrap_or(""));
    }
    out.replace("_x000D__x000A_", "\n")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
        .trim()
        .to_string()
}

const HIDE_KEY: &str = "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon\\SpecialAccounts\\UserList";

/// The administrator half of `--setup`: the account (made, or its password reset), hidden from the sign-in screen,
/// its profile made, and the firewall rules. The rules match the account and the sandbox's read SID (`sandbox_sid`),
/// which every sandboxed command's restricted token carries, so they hold for the restricted processes too.
pub fn setup_elevated(report: &str) -> Result<(), String> {
    let mut random = [0u8; 24];
    // SAFETY: a buffer of that size.
    if unsafe {
        BCryptGenRandom(
            null_mut(),
            random.as_mut_ptr(),
            random.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    } != 0
    {
        return Err("making a password failed".into());
    }
    // Hex plus one of each kind Windows' complexity rule asks for.
    let password: String = random.iter().map(|b| format!("{b:02x}")).collect::<String>() + "Aa1!";
    let read_sid = sandbox_sid(crate::windows::READ_CAPABILITY);
    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
$name = '{NAME}'
$pw = ConvertTo-SecureString ([Console]::In.ReadLine()) -AsPlainText -Force
$u = Get-LocalUser -Name $name -ErrorAction SilentlyContinue
if ($u) {{ Set-LocalUser -Name $name -Password $pw -PasswordNeverExpires $true -AccountNeverExpires; Enable-LocalUser -Name $name }}
else {{ $u = New-LocalUser -Name $name -Password $pw -PasswordNeverExpires -AccountNeverExpires -UserMayNotChangePassword -Description 'NeuralGTR Code: sandboxed commands, no network' }}
try {{ Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $name }} catch {{ }}
if (-not (Test-Path '{HIDE_KEY}')) {{ New-Item -Path '{HIDE_KEY}' -Force | Out-Null }}
New-ItemProperty -Path '{HIDE_KEY}' -Name $name -Value 0 -PropertyType DWord -Force | Out-Null
$who = "D:(A;;CC;;;$($u.SID.Value))(A;;CC;;;{read_sid})"
Remove-NetFirewallRule -Name '{RULE_OUT}','{RULE_IN}' -ErrorAction SilentlyContinue
New-NetFirewallRule -Name '{RULE_OUT}' -DisplayName 'NeuralGTR Code sandbox: no network' -Description 'Blocks the network for NeuralGTR Code commands run with Network for commands off.' -Direction Outbound -Action Block -LocalUser $who -Profile Any | Out-Null
New-NetFirewallRule -Name '{RULE_IN}' -DisplayName 'NeuralGTR Code sandbox: no incoming network' -Description 'Blocks incoming connections to NeuralGTR Code commands run with Network for commands off.' -Direction Inbound -Action Block -LocalUser $who -Profile Any | Out-Null
"#
    );
    powershell(&script, &password)?;
    // The account's profile is made by its first sign-in, which takes a while: do it now, not on the first command.
    // SAFETY: a zeroed STARTUPINFOW with its size is a valid empty one.
    let si: STARTUPINFOW = unsafe { zeroed() };
    let si = STARTUPINFOW {
        cb: size_of::<STARTUPINFOW>() as u32,
        ..si
    };
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let cmd = format!("{root}\\System32\\cmd.exe");
    let pi = start_as(
        &password,
        &cmd,
        &format!("\"{cmd}\" /d /c exit 0"),
        null(),
        Some(&root),
        &si,
        CREATE_NO_WINDOW,
    )?;
    // SAFETY: handles from CreateProcessWithLogonW.
    unsafe {
        WaitForSingleObject(pi.hProcess, INFINITE);
        CloseHandle(pi.hProcess);
        CloseHandle(pi.hThread);
    }
    std::fs::write(report, format!("ok\n{password}")).map_err(|e| format!("writing {report} failed: {e}"))
}

/// The administrator half of `--remove`: the rules, the account, its profile and its sign-in screen entry.
pub fn remove_elevated(report: &str) -> Result<(), String> {
    let script = format!(
        r#"$name = '{NAME}'
Remove-NetFirewallRule -Name '{RULE_OUT}','{RULE_IN}' -ErrorAction SilentlyContinue
$u = Get-LocalUser -Name $name -ErrorAction SilentlyContinue
if ($u) {{
  Get-CimInstance Win32_UserProfile | Where-Object SID -eq $u.SID.Value | Remove-CimInstance -ErrorAction SilentlyContinue
  Remove-LocalUser -Name $name
}}
Remove-ItemProperty -Path '{HIDE_KEY}' -Name $name -ErrorAction SilentlyContinue
"#
    );
    powershell(&script, "")?;
    std::fs::write(report, "ok\n").map_err(|e| format!("writing {report} failed: {e}"))
}

/// Starts this program again as an administrator (Windows asks the user) with `arg REPORT`, and returns what the
/// administrator half wrote to REPORT (its first line is `ok` or the error).
fn elevated(arg: &str) -> Result<String, String> {
    let report = data_dir()?.join("sandbox-setup.txt");
    let _ = std::fs::remove_file(&report);
    let exe = std::env::current_exe().map_err(|e| format!("finding the helper failed: {e}"))?;
    let (verb, file) = (wide("runas"), wide(&exe.to_string_lossy()));
    let params = wide(&format!("{arg} \"{}\"", report.display()));
    // SAFETY: a zeroed SHELLEXECUTEINFOW with its size and these fields set is valid; strings outlive the call.
    let code = unsafe {
        let mut info: SHELLEXECUTEINFOW = zeroed();
        info.cbSize = size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
        info.lpVerb = verb.as_ptr();
        info.lpFile = file.as_ptr();
        info.lpParameters = params.as_ptr();
        info.nShow = 0; // SW_HIDE
        if ShellExecuteExW(&mut info) == 0 {
            return Err(if GetLastError() == ERROR_CANCELLED {
                "the administrator prompt was cancelled".into()
            } else {
                last_error("asking for an administrator")
            });
        }
        if info.hProcess.is_null() || WaitForSingleObject(info.hProcess, INFINITE) == WAIT_FAILED {
            return Err(last_error("waiting for the administrator step"));
        }
        let mut code = 0u32;
        GetExitCodeProcess(info.hProcess, &mut code);
        CloseHandle(info.hProcess);
        code
    };
    let text = std::fs::read_to_string(&report).unwrap_or_default();
    let _ = std::fs::remove_file(&report);
    match text.split_once('\n') {
        Some(("ok", rest)) if code == 0 => Ok(rest.to_string()),
        _ => Err(if text.trim().is_empty() {
            format!("the administrator step failed (exit {code})")
        } else {
            text.trim().to_string()
        }),
    }
}

/// `--status`: whether commands can run with the network off, and if not, why.
pub fn status() -> Result<(), String> {
    password().ok_or("not set up (no password for the sandbox account)")?;
    sid()?;
    if !firewall_on() {
        return Err("Windows Firewall is off".into());
    }
    Ok(())
}

/// `--setup`: the account and its rules, made by an administrator; the password kept for this user.
pub fn setup() -> Result<(), String> {
    let password = elevated("--setup-elevated")?;
    std::fs::write(password_file()?, dpapi(password.as_bytes(), true)?).map_err(|e| format!("saving the sandbox account failed: {e}"))?;
    if !firewall_on() {
        return Err("set up, but Windows Firewall is off, so commands with the network off are refused until it is on".into());
    }
    Ok(())
}

/// `--remove`: undoes `--setup`.
pub fn remove() -> Result<(), String> {
    elevated("--remove-elevated")?;
    let _ = std::fs::remove_file(password_file()?);
    Ok(())
}
