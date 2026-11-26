//! The Windows calls: the restricted token, the folder grants, and the process in its job.
//!
//! How access works here: the command runs with a restricted copy of the user's own token at low integrity. A
//! restricted token passes a file's access check only when the file allows both the user (the usual check) and one
//! of the token's restricting SIDs (a second check), and a low-integrity process may write only objects labelled low.
//! So:
//! - the restricting SIDs are Everyone, Users, RESTRICTED and this sign-in's logon SID (what the system, Program
//!   Files, the NUL device and the desktop allow), the read capability, and the command's own write capabilities. The
//!   user's own folders allow only the user, SYSTEM and Administrators, so the home folder can't be read unless the
//!   policy grants it;
//! - each `--write` folder gets a capability SID of its own (derived from its path), an inheritable full-access entry
//!   for it, and an inheritable low integrity label. A command carries only its own folders' SIDs, so a command of one
//!   project can't write another project's folder even though both were granted once. Nothing else is labelled low,
//!   so nothing else can be written, whatever its permissions say;
//! - `--read` paths get a read entry for one shared read capability;
//! - the command's temp folder is one more write folder, in the app's local data;
//! - privileges are dropped (all but bypass-traverse checking), and Administrators, if the user is one, only denies.
//!
//! With `--no-network` the command runs as the sandbox account instead (account.rs), whose network a firewall rule
//! blocks: this program grants the account the same folders, starts itself again as the account (`--inner`), and
//! that second run restricts the account's own token the same way. A restricted token of the user can't have its
//! network taken away; an AppContainer could, but it can't open the NUL device, which git and most command-line tools
//! need; see docs/project/decisions.md ("2026-11-26: Windows command sandbox").
//!
//! Grants are added once and stay (checked before each command, so later runs don't touch the folder again).

use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_SUCCESS, GetLastError, HANDLE, HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE, SetHandleInformation, WAIT_FAILED,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, ConvertStringSidToSidW, EXPLICIT_ACCESS_W, GRANT_ACCESS, GetNamedSecurityInfoW,
    SDDL_REVISION_1, SE_FILE_OBJECT, SetEntriesInAclW, SetNamedSecurityInfoW, TRUSTEE_IS_SID, TRUSTEE_IS_UNKNOWN, TRUSTEE_W,
};
use windows_sys::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, CONTAINER_INHERIT_ACE, CreateRestrictedToken, DACL_SECURITY_INFORMATION, DISABLE_MAX_PRIVILEGE,
    EqualSid, GetAce, GetLengthSid, GetSecurityDescriptorSacl, GetTokenInformation, INHERIT_ONLY_ACE, LABEL_SECURITY_INFORMATION,
    NO_INHERITANCE, OBJECT_INHERIT_ACE, PSECURITY_DESCRIPTOR, PSID, SID_AND_ATTRIBUTES, SUB_CONTAINERS_AND_OBJECTS_INHERIT,
    SetTokenInformation, TOKEN_ADJUST_DEFAULT, TOKEN_ASSIGN_PRIMARY, TOKEN_DEFAULT_DACL, TOKEN_DUPLICATE, TOKEN_GROUPS,
    TOKEN_MANDATORY_LABEL, TOKEN_QUERY, TOKEN_USER, TokenDefaultDacl, TokenGroups, TokenIntegrityLevel, TokenUser,
};
use windows_sys::Win32::Security::{InitializeSecurityDescriptor, SECURITY_DESCRIPTOR, SetFileSecurityW, SetSecurityDescriptorDacl};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ALL_ACCESS, FILE_GENERIC_EXECUTE, FILE_GENERIC_READ, FILE_READ_ATTRIBUTES, FILE_TRAVERSE, SYNCHRONIZE,
};
use windows_sys::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject,
};
use windows_sys::Win32::System::Threading::STARTUPINFOW;
use windows_sys::Win32::System::Threading::{
    CREATE_NO_WINDOW, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, CreateProcessAsUserW, DeleteProcThreadAttributeList,
    EXTENDED_STARTUPINFO_PRESENT, GetCurrentProcess, GetExitCodeProcess, INFINITE, InitializeProcThreadAttributeList,
    LPPROC_THREAD_ATTRIBUTE_LIST, OpenProcessToken, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROCESS_INFORMATION, ResumeThread,
    STARTF_USESTDHANDLES, STARTUPINFOEXW, TerminateProcess, UpdateProcThreadAttribute, WaitForSingleObject,
};

use crate::account;
use crate::cli::{Policy, command_line, inner_args, quote, resolve, sandbox_sid};

pub const READ_CAPABILITY: &str = "NeuralGTR.CommandSandbox.Read";
/// Everyone, Users, RESTRICTED: what system files, Program Files and the NUL device allow.
const BASE_SIDS: [&str; 3] = ["S-1-1-0", "S-1-5-32-545", "S-1-5-12"];
const ADMINISTRATORS: &str = "S-1-5-32-544";
const LOW_INTEGRITY: &str = "S-1-16-4096";
const SYSTEM: &str = "S-1-5-18";
const SE_GROUP_INTEGRITY: u32 = 0x20;
const SECURITY_DESCRIPTOR_REVISION: u32 = 1;
const SE_GROUP_LOGON_ID: u32 = 0xC000_0000;
const ACCESS_ALLOWED_ACE_TYPE: u8 = 0;
const SYSTEM_MANDATORY_LABEL_ACE_TYPE: u8 = 0x11;
const SYSTEM_MANDATORY_LABEL_NO_WRITE_UP: u32 = 1;
const FILE_READ: u32 = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;
/// A parent folder's attributes only: tools look at every folder above the one they work in (git, before it makes
/// .git/HEAD), but this doesn't let them list what is in it.
const FILE_LOOK: u32 = FILE_READ_ATTRIBUTES | FILE_TRAVERSE | SYNCHRONIZE;
const GENERIC_ALL: u32 = 0x1000_0000;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn last_error(what: &str) -> String {
    // SAFETY: plain call.
    format!("{what} failed (Windows error {})", unsafe { GetLastError() })
}

/// One of the sandbox's own SIDs (see `cli::sandbox_sid`).
fn capability(name: &str) -> Result<PSID, String> {
    sid_from_string(&sandbox_sid(name))
}

fn sid_from_string(s: &str) -> Result<PSID, String> {
    let mut sid: PSID = null_mut();
    // SAFETY: valid string; Windows allocates the SID.
    if unsafe { ConvertStringSidToSidW(wide(s).as_ptr(), &mut sid) } == 0 {
        return Err(last_error("reading a SID"));
    }
    Ok(sid)
}

/// The SID for one write folder: its path, compared case-insensitively.
fn write_capability(dir: &str) -> Result<PSID, String> {
    capability(&format!(
        "NeuralGTR.CommandSandbox.Write:{}",
        dir.trim_end_matches(['\\', '/']).to_lowercase()
    ))
}

/// The ACEs of an ACL as (type, flags, mask, sid).
fn aces(acl: *const ACL) -> Vec<(u8, u8, u32, PSID)> {
    let mut out = Vec::new();
    if acl.is_null() {
        return out;
    }
    // SAFETY: `acl` is a valid ACL from GetNamedSecurityInfoW; both ACE types share ACCESS_ALLOWED_ACE's layout.
    unsafe {
        for i in 0..(*acl).AceCount as u32 {
            let mut ace: *mut c_void = null_mut();
            if GetAce(acl, i, &mut ace) == 0 {
                continue;
            }
            let h = &*(ace as *const ACE_HEADER);
            let a = &*(ace as *const ACCESS_ALLOWED_ACE);
            out.push((h.AceType, h.AceFlags, a.Mask, &a.SidStart as *const u32 as PSID));
        }
    }
    out
}

/// Adds an allow entry for `sid` on `path` (inherited by everything inside when `inherit`), unless one is there.
fn grant(path: &str, sid: PSID, mask: u32, inherit: bool) -> Result<(), String> {
    let name = wide(path);
    let mut dacl: *mut ACL = null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = null_mut();
    // SAFETY: valid path; Windows allocates the descriptor `dacl` points into.
    let err = unsafe {
        GetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            &mut dacl,
            null_mut(),
            &mut sd,
        )
    };
    if err != ERROR_SUCCESS {
        return Err(format!("reading the permissions of {path} failed (Windows error {err})"));
    }
    let want_flags = if inherit {
        (OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE) as u8
    } else {
        0
    };
    // SAFETY: both SIDs are valid.
    let present = aces(dacl).into_iter().any(|(t, f, m, s)| {
        t == ACCESS_ALLOWED_ACE_TYPE
            && f & INHERIT_ONLY_ACE as u8 == 0
            && f & want_flags == want_flags
            && m & mask == mask
            && unsafe { EqualSid(s, sid) } != 0
    });
    if present {
        return Ok(());
    }
    let entry = EXPLICIT_ACCESS_W {
        grfAccessPermissions: mask,
        grfAccessMode: GRANT_ACCESS,
        grfInheritance: if inherit {
            SUB_CONTAINERS_AND_OBJECTS_INHERIT
        } else {
            NO_INHERITANCE
        },
        Trustee: TRUSTEE_W {
            pMultipleTrustee: null_mut(),
            MultipleTrusteeOperation: 0,
            TrusteeForm: TRUSTEE_IS_SID,
            TrusteeType: TRUSTEE_IS_UNKNOWN,
            ptstrName: sid as *mut u16,
        },
    };
    let mut new_acl: *mut ACL = null_mut();
    // SAFETY: one entry; Windows allocates the merged ACL.
    let err = unsafe { SetEntriesInAclW(1, &entry, dacl, &mut new_acl) };
    if err != ERROR_SUCCESS {
        return Err(format!(
            "adding the sandbox to the permissions of {path} failed (Windows error {err})"
        ));
    }
    if !inherit {
        // Only this file or folder changes: SetNamedSecurityInfoW would walk everything inside it (a whole home
        // folder, for a parent of the project).
        // SAFETY: a descriptor on the stack holding the merged ACL, used for this one call.
        let ok = unsafe {
            let mut only: SECURITY_DESCRIPTOR = zeroed();
            InitializeSecurityDescriptor(&mut only as *mut _ as PSECURITY_DESCRIPTOR, SECURITY_DESCRIPTOR_REVISION) != 0
                && SetSecurityDescriptorDacl(&mut only as *mut _ as PSECURITY_DESCRIPTOR, 1, new_acl, 0) != 0
                && SetFileSecurityW(
                    name.as_ptr(),
                    DACL_SECURITY_INFORMATION,
                    &mut only as *mut _ as PSECURITY_DESCRIPTOR,
                ) != 0
        };
        return if ok {
            Ok(())
        } else {
            Err(last_error(&format!("changing the permissions of {path}")))
        };
    }
    // SAFETY: valid path and ACL. Children get the inheritable entry too.
    let err = unsafe {
        SetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            new_acl,
            null(),
        )
    };
    if err != ERROR_SUCCESS {
        return Err(format!("changing the permissions of {path} failed (Windows error {err})"));
    }
    Ok(())
}

/// Labels a write folder low integrity (inherited by everything inside), so a low-integrity sandboxed process may
/// write there, unless it already is.
fn low_label(path: &str) -> Result<(), String> {
    let name = wide(path);
    let low = sid_from_string(LOW_INTEGRITY)?;
    let mut sacl: *mut ACL = null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = null_mut();
    // SAFETY: valid path.
    let err = unsafe {
        GetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            LABEL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            null_mut(),
            &mut sacl,
            &mut sd,
        )
    };
    if err == ERROR_SUCCESS {
        let inherit = (OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE) as u8;
        // SAFETY: valid SIDs.
        let labelled = aces(sacl).into_iter().any(|(t, f, m, s)| {
            t == SYSTEM_MANDATORY_LABEL_ACE_TYPE
                && f & inherit == inherit
                && m & SYSTEM_MANDATORY_LABEL_NO_WRITE_UP != 0
                && unsafe { EqualSid(s, low) } != 0
        });
        if labelled {
            return Ok(());
        }
    }
    let mut label_sd: PSECURITY_DESCRIPTOR = null_mut();
    // SAFETY: a constant SDDL string: low integrity, no write up, inherited by files and folders.
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            wide("S:(ML;OICI;NW;;;LW)").as_ptr(),
            SDDL_REVISION_1,
            &mut label_sd,
            null_mut(),
        )
    } == 0
    {
        return Err(last_error("making the low integrity label"));
    }
    let (mut present, mut defaulted, mut label): (i32, i32, *mut ACL) = (0, 0, null_mut());
    // SAFETY: the descriptor just made.
    if unsafe { GetSecurityDescriptorSacl(label_sd, &mut present, &mut label, &mut defaulted) } == 0 || present == 0 {
        return Err(last_error("reading the low integrity label"));
    }
    // SAFETY: valid path and label ACL.
    let err = unsafe {
        SetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            LABEL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            null(),
            label,
        )
    };
    if err != ERROR_SUCCESS {
        return Err(format!("labelling {path} for the sandbox failed (Windows error {err})"));
    }
    Ok(())
}

fn exists(p: &str) -> bool {
    std::path::Path::new(p).exists()
}

fn is_dir(p: &str) -> bool {
    std::path::Path::new(p).is_dir()
}

/// One of the token's lists (user, groups), read into a buffer that keeps its SIDs alive.
fn token_info(token: HANDLE, class: i32) -> Result<Vec<u64>, String> {
    let mut len = 0u32;
    // SAFETY: the size query, then the read into a buffer of that size (u64s keep it aligned).
    unsafe {
        GetTokenInformation(token, class, null_mut(), 0, &mut len);
        let mut buf = vec![0u64; (len as usize).div_ceil(8)];
        if GetTokenInformation(token, class, buf.as_mut_ptr() as *mut c_void, len, &mut len) == 0 {
            return Err(last_error("reading the user's sign-in"));
        }
        Ok(buf)
    }
}

/// The user's token restricted to `restrict`, at low integrity, with a default permission for what the command makes
/// (its own processes, pipes) that the restricted token itself passes.
fn restricted_token(restrict: &[PSID]) -> Result<HANDLE, String> {
    // SAFETY: plain token calls on this process's own token; every buffer outlives the calls that read it.
    unsafe {
        let mut own: HANDLE = null_mut();
        if OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ASSIGN_PRIMARY | TOKEN_ADJUST_DEFAULT,
            &mut own,
        ) == 0
        {
            return Err(last_error("opening the user's sign-in"));
        }
        let groups_buf = token_info(own, TokenGroups)?;
        let groups = &*(groups_buf.as_ptr() as *const TOKEN_GROUPS);
        let list = std::slice::from_raw_parts(groups.Groups.as_ptr(), groups.GroupCount as usize);
        let logon = list
            .iter()
            .find(|g| g.Attributes & SE_GROUP_LOGON_ID == SE_GROUP_LOGON_ID)
            .map(|g| g.Sid)
            .ok_or("the sign-in has no logon SID")?;
        let user_buf = token_info(own, TokenUser)?;
        let user = (*(user_buf.as_ptr() as *const TOKEN_USER)).User.Sid;

        let mut sids: Vec<SID_AND_ATTRIBUTES> = BASE_SIDS
            .iter()
            .map(|s| sid_from_string(s))
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .chain([logon])
            .chain(restrict.iter().copied())
            .map(|sid| SID_AND_ATTRIBUTES { Sid: sid, Attributes: 0 })
            .collect();
        let disable = [SID_AND_ATTRIBUTES {
            Sid: sid_from_string(ADMINISTRATORS)?,
            Attributes: 0,
        }];
        let mut token: HANDLE = null_mut();
        if CreateRestrictedToken(
            own,
            DISABLE_MAX_PRIVILEGE,
            disable.len() as u32,
            disable.as_ptr(),
            0,
            null(),
            sids.len() as u32,
            sids.as_mut_ptr(),
            &mut token,
        ) == 0
        {
            return Err(last_error("making the sandbox's sign-in"));
        }
        CloseHandle(own);

        let low = sid_from_string(LOW_INTEGRITY)?;
        let label = TOKEN_MANDATORY_LABEL {
            Label: SID_AND_ATTRIBUTES {
                Sid: low,
                Attributes: SE_GROUP_INTEGRITY,
            },
        };
        if SetTokenInformation(
            token,
            TokenIntegrityLevel,
            &label as *const _ as *const c_void,
            size_of::<TOKEN_MANDATORY_LABEL>() as u32 + GetLengthSid(low),
        ) == 0
        {
            return Err(last_error("lowering the sandbox's integrity"));
        }

        let system = sid_from_string(SYSTEM)?;
        let entries: Vec<EXPLICIT_ACCESS_W> = [user, system, logon]
            .into_iter()
            .map(|sid| EXPLICIT_ACCESS_W {
                grfAccessPermissions: GENERIC_ALL,
                grfAccessMode: GRANT_ACCESS,
                grfInheritance: NO_INHERITANCE,
                Trustee: TRUSTEE_W {
                    pMultipleTrustee: null_mut(),
                    MultipleTrusteeOperation: 0,
                    TrusteeForm: TRUSTEE_IS_SID,
                    TrusteeType: TRUSTEE_IS_UNKNOWN,
                    ptstrName: sid as *mut u16,
                },
            })
            .collect();
        let mut dacl: *mut ACL = null_mut();
        let err = SetEntriesInAclW(entries.len() as u32, entries.as_ptr(), null(), &mut dacl);
        if err != ERROR_SUCCESS {
            return Err(format!("making the sandbox's default permissions failed (Windows error {err})"));
        }
        let default = TOKEN_DEFAULT_DACL { DefaultDacl: dacl };
        if SetTokenInformation(
            token,
            TokenDefaultDacl,
            &default as *const _ as *const c_void,
            size_of::<TOKEN_DEFAULT_DACL>() as u32,
        ) == 0
        {
            return Err(last_error("setting the sandbox's default permissions"));
        }
        Ok(token)
    }
}

/// The command's temp folder, in the app's local data. It is set up as one more write folder.
fn temp_folder() -> Result<String, String> {
    let base = std::env::var("LOCALAPPDATA").map_err(|_| "LOCALAPPDATA is not set".to_string())?;
    let temp = format!("{base}\\NeuralGTR\\SandboxTemp");
    std::fs::create_dir_all(&temp).map_err(|e| format!("making the sandbox's temp folder failed: {e}"))?;
    Ok(temp)
}

pub fn run(policy: &Policy) -> Result<u32, String> {
    let read = capability(READ_CAPABILITY)?;
    if policy.inner {
        // The second run, as the sandbox account: the folders are set up and the environment is the user's.
        let mut restrict = vec![read];
        for w in &policy.write {
            restrict.push(write_capability(w)?);
        }
        return start(restricted_token(&restrict)?, policy);
    }
    let password = if policy.offline {
        if !account::firewall_on() {
            return Err("Network for commands is off, but Windows Firewall is off, so the network can't be blocked: turn Windows Firewall on, or turn Network for commands on".into());
        }
        Some(account::password().ok_or(
            "Network for commands is off, which on Windows needs a one-time setup by an administrator: choose Set up next to Network for commands in the Inspector, or turn the network on",
        )?)
    } else {
        None
    };
    let account_sid = if password.is_some() { Some(account::sid()?) } else { None };
    // Everyone a grant is for: the sandbox's SID, and the sandbox account when the command runs as it.
    let with_account = |sid: PSID| -> Vec<PSID> {
        std::iter::once(sid)
            .chain(account_sid.as_ref().map(|b| b.as_ptr() as PSID))
            .collect()
    };
    let exe = std::env::current_exe().map_err(|e| format!("finding the helper failed: {e}"))?;
    let exe = exe.to_string_lossy().into_owned();
    // Reads are a convenience (tools on PATH, the git config): one that can't be granted (a folder this user doesn't
    // own) is left out, and the command simply can't read it.
    for sid in with_account(read) {
        for d in policy.read.iter().filter(|d| is_dir(d)) {
            let _ = grant(d, sid, FILE_READ, true);
        }
        for f in policy.read_files.iter().filter(|f| exists(f) && !is_dir(f)) {
            let _ = grant(f, sid, FILE_READ, false);
        }
    }
    if let Some(sid) = &account_sid {
        // The account starts this program again, so it must be able to run it (the app is installed in the user's
        // own folder).
        grant(&exe, sid.as_ptr() as PSID, FILE_READ, false)?;
    }
    let temp = temp_folder()?;
    let mut restrict = vec![read];
    // The folders above each granted one, up to the drive (which every user may look at already).
    let mut parents: Vec<String> = Vec::new();
    let offline_paths = password.as_ref().map(|_| [exe.clone(), temp.clone()]);
    for p in policy
        .write
        .iter()
        .chain(&policy.read)
        .chain(&policy.read_files)
        .chain(offline_paths.iter().flatten())
    {
        let mut at = std::path::Path::new(p).parent();
        while let Some(d) = at.filter(|d| d.parent().is_some()) {
            let d = d.to_string_lossy().into_owned();
            if parents.contains(&d) {
                break;
            }
            parents.push(d);
            at = std::path::Path::new(parents.last().unwrap()).parent();
        }
    }
    for sid in with_account(read) {
        for d in &parents {
            let _ = grant(d, sid, FILE_LOOK, false);
        }
    }
    // Writes are the boundary: a folder that can't be set up stops the command (like a missing one in bubblewrap,
    // a folder that isn't there is left out).
    for w in policy.write.iter().map(String::as_str).chain([temp.as_str()]).filter(|w| is_dir(w)) {
        let cap = write_capability(w)?;
        for sid in with_account(cap) {
            grant(w, sid, FILE_ALL_ACCESS, true)?;
        }
        low_label(w)?;
        restrict.push(cap);
    }
    // SAFETY: single-threaded; the child inherits this environment.
    unsafe {
        std::env::set_var("TEMP", &temp);
        std::env::set_var("TMP", &temp);
    }
    // Windows' own TLS (Schannel) refuses a restricted sign-in, so git uses its OpenSSL backend instead (Git for
    // Windows ships both). Added after any config the user passes the same way.
    let n: usize = std::env::var("GIT_CONFIG_COUNT").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    // SAFETY: single-threaded; the child inherits this environment.
    unsafe {
        std::env::set_var(format!("GIT_CONFIG_KEY_{n}"), "http.sslBackend");
        std::env::set_var(format!("GIT_CONFIG_VALUE_{n}"), "openssl");
        std::env::set_var("GIT_CONFIG_COUNT", (n + 1).to_string());
    }
    if let Some(password) = password {
        let line: Vec<String> = std::iter::once(exe.clone())
            .chain(inner_args(policy, &temp))
            .map(|a| quote(&a))
            .collect();
        return spawn_as_account(&password, &exe, &line.join(" "));
    }
    start(restricted_token(&restrict)?, policy)
}

/// Resolves the program and starts it with `token`.
fn start(token: HANDLE, policy: &Policy) -> Result<u32, String> {
    let comspec = std::env::var("ComSpec").unwrap_or_else(|_| {
        format!(
            "{}\\System32\\cmd.exe",
            std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())
        )
    });
    let path_env = std::env::var("PATH").unwrap_or_default();
    let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
    let program = resolve(&policy.argv[0], &path_env, &pathext, exists).ok_or(format!("{} was not found on PATH", policy.argv[0]))?;
    let (app, line) = command_line(&program, &policy.argv, &comspec);
    spawn(token, &app, &line)
}

/// The standard handles, made inheritable, each listed once (stdout and stderr are often one pipe).
fn std_handles() -> Vec<HANDLE> {
    let mut handles: Vec<HANDLE> = Vec::new();
    for which in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        // SAFETY: plain calls on our own handles.
        let h = unsafe { GetStdHandle(which) };
        if !h.is_null()
            && h != INVALID_HANDLE_VALUE
            && !handles.contains(&h)
            && unsafe { SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) } != 0
        {
            handles.push(h);
        }
    }
    handles
}

/// This program again as the sandbox account (`--inner`), with this environment, the current folder and the standard
/// handles.
fn spawn_as_account(password: &str, exe: &str, line: &str) -> Result<u32, String> {
    std_handles();
    let mut env: Vec<u16> = Vec::new();
    for (k, v) in std::env::vars_os() {
        env.extend(k.to_string_lossy().encode_utf16());
        env.push('=' as u16);
        env.extend(v.to_string_lossy().encode_utf16());
        env.push(0);
    }
    env.push(0);
    let cwd = std::env::current_dir().map_err(|e| format!("reading the current folder failed: {e}"))?;
    // SAFETY: a zeroed STARTUPINFOW with its size and the standard handles is valid.
    let pi = unsafe {
        let mut si: STARTUPINFOW = zeroed();
        si.cb = size_of::<STARTUPINFOW>() as u32;
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        account::start_as(
            password,
            exe,
            line,
            env.as_ptr() as *const c_void,
            Some(&cwd.to_string_lossy()),
            &si,
            CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
        )?
    };
    supervise(pi)
}

fn spawn(token: HANDLE, app: &str, line: &str) -> Result<u32, String> {
    // Only the standard handles reach the command (no other handle this process inherited).
    let handles = std_handles();
    // SAFETY: zeroed PROCESS_INFORMATION is valid output space.
    let mut pi: PROCESS_INFORMATION = unsafe { zeroed() };
    // SAFETY: the usual two-call attribute list setup; `buf` outlives the CreateProcessAsUserW call.
    unsafe {
        let mut size = 0usize;
        InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut size);
        let mut buf = vec![0u8; size];
        let list = buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if InitializeProcThreadAttributeList(list, 1, 0, &mut size) == 0 {
            return Err(last_error("InitializeProcThreadAttributeList"));
        }
        if !handles.is_empty()
            && UpdateProcThreadAttribute(
                list,
                0,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                handles.as_ptr() as *const c_void,
                handles.len() * size_of::<HANDLE>(),
                null_mut(),
                null(),
            ) == 0
        {
            return Err(last_error("passing the standard handles"));
        }
        let mut si: STARTUPINFOEXW = zeroed();
        si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        si.lpAttributeList = list;
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.StartupInfo.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        si.StartupInfo.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        si.StartupInfo.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        let app_w = wide(app);
        let mut line_w = wide(line);
        let flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT;
        let ok = CreateProcessAsUserW(
            token,
            app_w.as_ptr(),
            line_w.as_mut_ptr(),
            null(),
            null(),
            (!handles.is_empty()) as i32,
            flags,
            null(),
            null(),
            &si.StartupInfo,
            &mut pi,
        );
        DeleteProcThreadAttributeList(list);
        CloseHandle(token);
        if ok == 0 {
            return Err(last_error(&format!("starting {app} in the sandbox")));
        }
    }
    supervise(pi)
}

/// Puts the started (suspended) process in a job that ends with this program, lets it run, and returns its exit code.
fn supervise(pi: PROCESS_INFORMATION) -> Result<u32, String> {
    // SAFETY: `pi` holds the handles of a process just created suspended.
    unsafe {
        // Every process the command starts ends with it, like bubblewrap's process namespace: the job is closed when
        // this program exits (or is ended by the app).
        let job = CreateJobObjectW(null(), null());
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if job.is_null()
            || SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ) == 0
            || AssignProcessToJobObject(job, pi.hProcess) == 0
        {
            let e = last_error("putting the command in a job");
            TerminateProcess(pi.hProcess, 1);
            return Err(e);
        }
        ResumeThread(pi.hThread);
        CloseHandle(pi.hThread);
        if WaitForSingleObject(pi.hProcess, INFINITE) == WAIT_FAILED {
            return Err(last_error("waiting for the command"));
        }
        let mut code = 0u32;
        GetExitCodeProcess(pi.hProcess, &mut code);
        CloseHandle(pi.hProcess);
        Ok(code)
    }
}
