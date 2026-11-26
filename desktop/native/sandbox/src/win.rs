//! The Windows part: the AppContainer profile, folder grants, the job object and the process.

use std::ffi::{OsStr, c_void};
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_SUCCESS, GetLastError, HANDLE, HANDLE_FLAG_INHERIT, LocalFree, SetHandleInformation, WAIT_OBJECT_0,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertStringSidToSidW, EXPLICIT_ACCESS_W, GRANT_ACCESS, GetNamedSecurityInfoW, NO_MULTIPLE_TRUSTEE, SE_FILE_OBJECT, SetEntriesInAclW,
    SetNamedSecurityInfoW, TRUSTEE_IS_SID, TRUSTEE_IS_WELL_KNOWN_GROUP, TRUSTEE_W,
};
use windows_sys::Win32::Security::Isolation::{
    CreateAppContainerProfile, DeriveAppContainerSidFromAppContainerName, GetAppContainerFolderPath,
};
use windows_sys::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, CONTAINER_INHERIT_ACE, DACL_SECURITY_INFORMATION, EqualSid, FreeSid, GetAce, OBJECT_INHERIT_ACE,
    PSID, SECURITY_CAPABILITIES, SID_AND_ATTRIBUTES, SUB_CONTAINERS_AND_OBJECTS_INHERIT,
};
use windows_sys::Win32::Storage::FileSystem::{DELETE, FILE_GENERIC_EXECUTE, FILE_GENERIC_READ, FILE_GENERIC_WRITE};
use windows_sys::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject,
};
use windows_sys::Win32::System::Threading::{
    CREATE_SUSPENDED, CreateProcessW, DeleteProcThreadAttributeList, EXTENDED_STARTUPINFO_PRESENT, GetExitCodeProcess, INFINITE,
    InitializeProcThreadAttributeList, LPPROC_THREAD_ATTRIBUTE_LIST, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
    PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, PROCESS_INFORMATION, ResumeThread, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    UpdateProcThreadAttribute, WaitForSingleObject,
};

use crate::cli::{Request, Run, command_line};

/// The app's one AppContainer: every sandboxed command runs as it.
const PROFILE: &str = "NeuralGTR.CodeSandbox";
const SE_GROUP_ENABLED: u32 = 0x4;
const ACCESS_ALLOWED_ACE_TYPE: u8 = 0;
/// HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS).
const PROFILE_EXISTS: i32 = 0x800700B7_u32 as i32;
/// The network capabilities: reach the internet, and machines on the local network.
const NETWORK_CAPABILITIES: [&str; 2] = ["S-1-15-3-1", "S-1-15-3-3"];

const READ: u32 = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;
const WRITE: u32 = FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE;

fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(Some(0)).collect()
}

fn last_error(what: &str) -> String {
    format!("{what} failed (Windows error {})", unsafe { GetLastError() })
}

/// A SID Windows allocated; freed with the call it came from.
struct Sid {
    ptr: PSID,
    local: bool,
}
impl Drop for Sid {
    fn drop(&mut self) {
        unsafe {
            if self.local {
                LocalFree(self.ptr as _);
            } else {
                FreeSid(self.ptr);
            }
        }
    }
}

struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

/// The AppContainer's SID, making the profile the first time.
fn container_sid() -> Result<Sid, String> {
    let name = wide(PROFILE);
    let display = wide("NeuralGTR Code sandbox");
    let mut sid: PSID = null_mut();
    let hr = unsafe { CreateAppContainerProfile(name.as_ptr(), display.as_ptr(), display.as_ptr(), null(), 0, &mut sid) };
    if hr == 0 {
        return Ok(Sid { ptr: sid, local: false });
    }
    if hr != PROFILE_EXISTS {
        return Err(format!("making the AppContainer profile failed (0x{:08x})", hr as u32));
    }
    let hr = unsafe { DeriveAppContainerSidFromAppContainerName(name.as_ptr(), &mut sid) };
    if hr != 0 {
        return Err(format!("finding the AppContainer failed (0x{:08x})", hr as u32));
    }
    Ok(Sid { ptr: sid, local: false })
}

/// Whether the folder's DACL already allows the container `mask`, inherited by what's inside.
unsafe fn already_granted(dacl: *const ACL, sid: PSID, mask: u32) -> bool {
    if dacl.is_null() {
        return false;
    }
    for i in 0..unsafe { (*dacl).AceCount } as u32 {
        let mut ace: *mut c_void = null_mut();
        if unsafe { GetAce(dacl, i, &mut ace) } == 0 {
            continue;
        }
        let header = ace as *const ACE_HEADER;
        let inherit = (CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE) as u8;
        if unsafe { (*header).AceType } != ACCESS_ALLOWED_ACE_TYPE || unsafe { (*header).AceFlags } & inherit != inherit {
            continue;
        }
        let allowed = ace as *const ACCESS_ALLOWED_ACE;
        let ace_sid = unsafe { &(*allowed).SidStart } as *const u32 as PSID;
        if unsafe { EqualSid(ace_sid, sid) } != 0 && unsafe { (*allowed).Mask } & mask == mask {
            return true;
        }
    }
    false
}

/// Gives the container `mask` on a folder and everything in it. Done once: a folder that already has it is left alone,
/// since setting it again walks every file below (slow in a big project).
fn grant(dir: &str, sid: PSID, mask: u32) -> Result<(), String> {
    let path = wide(dir);
    let mut dacl: *mut ACL = null_mut();
    let mut descriptor: *mut c_void = null_mut();
    let err = unsafe {
        GetNamedSecurityInfoW(
            path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            &mut dacl,
            null_mut(),
            &mut descriptor,
        )
    };
    if err != ERROR_SUCCESS {
        return Err(format!("reading the permissions of {dir} failed (Windows error {err})"));
    }
    let result = (|| {
        if unsafe { already_granted(dacl, sid, mask) } {
            return Ok(());
        }
        let access = EXPLICIT_ACCESS_W {
            grfAccessPermissions: mask,
            grfAccessMode: GRANT_ACCESS,
            grfInheritance: SUB_CONTAINERS_AND_OBJECTS_INHERIT,
            Trustee: TRUSTEE_W {
                pMultipleTrustee: null_mut(),
                MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                TrusteeForm: TRUSTEE_IS_SID,
                TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP,
                ptstrName: sid as *mut u16,
            },
        };
        let mut updated: *mut ACL = null_mut();
        let err = unsafe { SetEntriesInAclW(1, &access, dacl, &mut updated) };
        if err != ERROR_SUCCESS {
            return Err(format!("adding a permission for {dir} failed (Windows error {err})"));
        }
        let err = unsafe {
            SetNamedSecurityInfoW(
                path.as_ptr(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                null_mut(),
                null_mut(),
                updated,
                null(),
            )
        };
        unsafe { LocalFree(updated as _) };
        if err != ERROR_SUCCESS {
            return Err(format!("setting the permissions of {dir} failed (Windows error {err})"));
        }
        Ok(())
    })();
    unsafe { LocalFree(descriptor as _) };
    result
}

/// The container's own folder (`%LOCALAPPDATA%\Packages\<profile>\AC`), whose Temp the command uses.
fn container_temp(sid: PSID) -> Option<String> {
    let mut sid_text: *mut u16 = null_mut();
    if unsafe { windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW(sid, &mut sid_text) } == 0 {
        return None;
    }
    let mut folder: *mut u16 = null_mut();
    let hr = unsafe { GetAppContainerFolderPath(sid_text, &mut folder) };
    unsafe { LocalFree(sid_text as _) };
    if hr != 0 {
        return None;
    }
    let len = (0..).take_while(|&i| unsafe { *folder.add(i) } != 0).count();
    let path = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(folder, len) });
    unsafe { windows_sys::Win32::System::Com::CoTaskMemFree(folder as _) };
    let temp = format!("{path}\\Temp");
    std::fs::create_dir_all(&temp).ok()?;
    Some(temp)
}

pub fn run(request: Request) -> Result<i32, String> {
    let run = match request {
        Request::Probe => Run {
            argv: vec!["cmd.exe".into(), "/d".into(), "/c".into(), "exit 0".into()],
            ..Run::default()
        },
        Request::Run(r) => r,
    };
    let sid = container_sid()?;
    for dir in &run.write {
        if std::path::Path::new(dir).is_dir() {
            grant(dir, sid.ptr, WRITE)?;
        }
    }
    // A tool folder whose permissions can't be changed (one the user doesn't own) stays unreadable: the command may
    // then fail to find a program, which says so itself.
    for dir in &run.read {
        if std::path::Path::new(dir).is_dir() {
            let _ = grant(dir, sid.ptr, READ);
        }
    }
    if let Some(temp) = container_temp(sid.ptr) {
        // SAFETY: single-threaded; the child inherits this environment.
        unsafe {
            std::env::set_var("TEMP", &temp);
            std::env::set_var("TMP", &temp);
        }
    }

    let caps: Vec<Sid> = if run.network {
        NETWORK_CAPABILITIES
            .iter()
            .map(|s| {
                let text = wide(s);
                let mut p: PSID = null_mut();
                if unsafe { ConvertStringSidToSidW(text.as_ptr(), &mut p) } == 0 {
                    return Err(last_error("reading a capability"));
                }
                Ok(Sid { ptr: p, local: true })
            })
            .collect::<Result<_, _>>()?
    } else {
        Vec::new()
    };
    let mut cap_attrs: Vec<SID_AND_ATTRIBUTES> = caps
        .iter()
        .map(|c| SID_AND_ATTRIBUTES {
            Sid: c.ptr,
            Attributes: SE_GROUP_ENABLED,
        })
        .collect();
    let mut security = SECURITY_CAPABILITIES {
        AppContainerSid: sid.ptr,
        Capabilities: if cap_attrs.is_empty() { null_mut() } else { cap_attrs.as_mut_ptr() },
        CapabilityCount: cap_attrs.len() as u32,
        Reserved: 0,
    };

    // The job: everything the command starts ends with this launcher.
    let job = Handle(unsafe { CreateJobObjectW(null(), null()) });
    if job.0.is_null() {
        return Err(last_error("making a job object"));
    }
    let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if unsafe {
        SetInformationJobObject(
            job.0,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const c_void,
            std::mem::size_of_val(&limits) as u32,
        )
    } == 0
    {
        return Err(last_error("setting up the job object"));
    }

    // The command gets this launcher's stdin, stdout and stderr, and no other handle.
    let mut std_handles: Vec<HANDLE> = [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE]
        .iter()
        .map(|&h| unsafe { GetStdHandle(h) })
        .collect();
    std_handles.retain(|h| !h.is_null() && *h as isize != -1);
    std_handles.dedup();
    for &h in &std_handles {
        unsafe { SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) };
    }

    let mut size = 0usize;
    unsafe { InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size) };
    let mut attr_buf = vec![0u8; size];
    let attrs = attr_buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
    if unsafe { InitializeProcThreadAttributeList(attrs, 2, 0, &mut size) } == 0 {
        return Err(last_error("preparing the process"));
    }
    let result = (|| {
        if unsafe {
            UpdateProcThreadAttribute(
                attrs,
                0,
                PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize,
                &mut security as *mut _ as *const c_void,
                std::mem::size_of_val(&security),
                null_mut(),
                null(),
            )
        } == 0
        {
            return Err(last_error("setting the AppContainer"));
        }
        if !std_handles.is_empty()
            && unsafe {
                UpdateProcThreadAttribute(
                    attrs,
                    0,
                    PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                    std_handles.as_ptr() as *const c_void,
                    std::mem::size_of::<HANDLE>() * std_handles.len(),
                    null_mut(),
                    null(),
                )
            } == 0
        {
            return Err(last_error("limiting the handles"));
        }
        let mut si: STARTUPINFOEXW = unsafe { std::mem::zeroed() };
        si.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        si.lpAttributeList = attrs;
        if std_handles.len() == 3 {
            si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            si.StartupInfo.hStdInput = std_handles[0];
            si.StartupInfo.hStdOutput = std_handles[1];
            si.StartupInfo.hStdError = std_handles[2];
        }
        let mut cmd = wide(command_line(&run.argv));
        let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
        let inherit = (!std_handles.is_empty()) as i32;
        if unsafe {
            CreateProcessW(
                null(),
                cmd.as_mut_ptr(),
                null(),
                null(),
                inherit,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED,
                null(),
                null(),
                &si.StartupInfo,
                &mut pi,
            )
        } == 0
        {
            return Err(last_error(&format!("starting {}", run.argv[0])));
        }
        let process = Handle(pi.hProcess);
        let thread = Handle(pi.hThread);
        if unsafe { AssignProcessToJobObject(job.0, process.0) } == 0 {
            // Never let it run outside the job: a stop would leave its children running.
            unsafe { windows_sys::Win32::System::Threading::TerminateProcess(process.0, 125) };
            return Err(last_error("adding the command to its job"));
        }
        unsafe { ResumeThread(thread.0) };
        if unsafe { WaitForSingleObject(process.0, INFINITE) } != WAIT_OBJECT_0 {
            return Err(last_error("waiting for the command"));
        }
        let mut code = 0u32;
        unsafe { GetExitCodeProcess(process.0, &mut code) };
        Ok(code as i32)
    })();
    unsafe { DeleteProcThreadAttributeList(attrs) };
    drop(caps);
    result
}
