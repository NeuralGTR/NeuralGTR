; The app's Windows installer, compiled by windows.mjs (docs/product/desktop-core.md#packages). For one user, without
; an administrator. The program is beside a folder named after its version with everything else: a new version's folder is
; written whole before the program is replaced, so one that stops halfway leaves the old app as it was.

[Setup]
AppId={{6B0B5C57-3C0E-4E63-9C34-0B7F0C0A7D52}
AppName={#Name}
AppVersion={#Version}
AppVerName={#Name} {#Version}
AppPublisher=NeuralGTR
AppPublisherURL=https://github.com/NeuralGTR/NeuralGTR
VersionInfoVersion={#Copy(Version, 1, Pos("-", Version + "-") - 1)}
DefaultDirName={localappdata}\Programs\{#Name}
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed={#Arch}
ArchitecturesInstallIn64BitMode={#Arch}
MinVersion=10.0.17763
SetupIconFile={#Icon}
UninstallDisplayIcon={app}\{#Program}.exe
UninstallDisplayName={#Name}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
; It waits for the app by itself (PrepareToInstall), and never ends it: a task may be running.
CloseApplications=no

[Files]
Source: "{#From}\{#Version}\*"; DestDir: "{app}\{#Version}"; Flags: recursesubdirs createallsubdirs ignoreversion
; Last.
Source: "{#From}\{#Program}.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{app}\{#Program}.exe"; AppUserModelID: "com.neuralgtr.native"

[Run]
Filename: "{app}\{#Program}.exe"; Description: "{cm:LaunchProgram,{#Name}}"; Flags: nowait postinstall skipifsilent

[Registry]
; Written by the app when the user has it start at login; only taken away here, and led to today's program (LeadToNew).
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "com.neuralgtr.native"; Flags: uninsdeletevalue dontcreatekey
; Links that open the app. It takes one only when nothing is beside it in the command.
Root: HKCU; Subkey: "Software\Classes\neuralgtr"; ValueType: string; ValueData: "URL:{#Name}"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\neuralgtr"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\neuralgtr\shell\open\command"; ValueType: string; ValueData: """{app}\{#Program}.exe"" ""%1"""

[UninstallDelete]
; Only what installers put here: the user's data is elsewhere and stays.
Type: filesandordirs; Name: "{app}\{#Version}"
Type: dirifempty; Name: "{app}"

[Code]
{ WebView2 shows web pages. Windows 11 has it, and nearly every Windows 10. }
function HasWebView2: Boolean;
var
  Key, V: String;
begin
  Key := 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Result := (RegQueryStringValue(HKLM32, 'SOFTWARE\' + Key, 'pv', V) or RegQueryStringValue(HKCU, 'Software\' + Key, 'pv', V))
    and (V <> '') and (V <> '0.0.0.0');
end;

{ Microsoft's own installer of it, for this user, once its signature is checked. The app works without it, but for its pages. }
procedure GetWebView2;
var
  F, Check: String;
  Code: Integer;
begin
  try
    DownloadTemporaryFile('https://go.microsoft.com/fwlink/p/?LinkId=2124703', 'webview2.exe', '', nil);
    F := ExpandConstant('{tmp}\webview2.exe');
    Check := F;
    StringChangeEx(Check, '''', '''''', True);
    { Its own modules only: started from PowerShell 7, it would be given that one's, which it can't load. }
    Check := '-NoProfile -NonInteractive -Command "$ErrorActionPreference = ''Stop''; $env:PSModulePath = $PSHOME + ''\Modules''; '
      + '$s = Get-AuthenticodeSignature -LiteralPath ''' + Check + '''; if ($s.Status -ne ''Valid'') { exit 2 }; '
      + 'if ($s.SignerCertificate.Subject -notlike ''*O=Microsoft Corporation,*'') { exit 3 }; exit 0"';
    if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Check, '', SW_HIDE, ewWaitUntilTerminated, Code) then
      Code := -1;
    if Code <> 0 then
    begin
      case Code of
        2: Log('WebView2 was refused: its signature is not valid.');
        3: Log('WebView2 was refused: it is not signed by Microsoft.');
      else
        Log(Format('WebView2 was refused: its signature could not be checked (%d).', [Code]));
      end;
      Exit;
    end;
    Log('WebView2 comes from Microsoft.');
    Exec(F, '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, Code);
    Log(Format('WebView2''s installer ended with %d.', [Code]));
  except
    Log('WebView2 could not be fetched: ' + GetExceptionMessage);
  end;
end;

function AppFile: String;
begin
  Result := ExpandConstant('{app}\{#Program}.exe');
end;

{ What the program was called in 0.7.0. }
function OldFile: String;
begin
  Result := ExpandConstant('{app}\{#Before}.exe');
end;

{ Windows lets no one write to a program that runs. }
function Runs(const Name: String): Boolean;
var
  F: TFileStream;
begin
  Result := False;
  if FileExists(Name) then
    try
      F := TFileStream.Create(Name, fmOpenReadWrite);
      F.Free;
    except
      Result := True;
    end;
end;

function Running: Boolean;
begin
  Result := Runs(AppFile) or Runs(OldFile);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Tries: Integer;
begin
  Tries := 0;
  while Running and (Tries < 120) do
  begin
    Sleep(250);
    Tries := Tries + 1;
  end;
  if Running then
    Result := '{#Name} is still open. Close it, then try again.'
  else
    Result := '';
end;

{ The folders of other versions, once the new one is there. A file still in use keeps its folder until the next time. }
procedure DeleteOthers;
var
  F: TFindRec;
  Folder: String;
begin
  if FindFirst(ExpandConstant('{app}\*'), F) then
  try
    repeat
      Folder := ExpandConstant('{app}\') + F.Name;
      if (F.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0) and (F.Name <> '.') and (F.Name <> '..') and (F.Name <> '{#Version}')
        and FileExists(Folder + '\host\app-host.js') then
        DelTree(Folder, True, True, True);
    until not FindNext(F);
  finally
    FindClose(F);
  end;
end;

{ The user's own shortcuts in a folder that open the program under its old name, and no others. }
procedure LeadShortcuts(const Folder: String);
var
  F: TFindRec;
  Shell, Link: Variant;
begin
  if not FindFirst(Folder + '\*.lnk', F) then
    Exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    repeat
      try
        Link := Shell.CreateShortcut(Folder + '\' + F.Name);
        if CompareText(Link.TargetPath, OldFile) = 0 then
        begin
          Link.TargetPath := AppFile;
          Link.Save;
          Log('This shortcut opens the new program now: ' + F.Name);
        end;
      except
        Log('This shortcut was left as it is: ' + F.Name + ': ' + GetExceptionMessage);
      end;
    until not FindNext(F);
  except
    Log('The shortcuts could not be looked at: ' + GetExceptionMessage);
  finally
    FindClose(F);
  end;
end;

{ From the program's old name to today's: what starts it, and last the old program itself. One that stops before that is finished by the next installer. }
procedure LeadToNew;
var
  Key, Start: String;
begin
  if not FileExists(OldFile) then
    Exit;
  Key := 'Software\Microsoft\Windows\CurrentVersion\Run';
  if RegQueryStringValue(HKCU, Key, 'com.neuralgtr.native', Start) and (StringChangeEx(Start, OldFile, AppFile, True) > 0) then
    if not RegWriteStringValue(HKCU, Key, 'com.neuralgtr.native', Start) then
      Log('The entry for the login could not be written.');
  LeadShortcuts(ExpandConstant('{userdesktop}'));
  LeadShortcuts(ExpandConstant('{userappdata}\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'));
  if not DeleteFile(OldFile) then
    Log('The program under its old name could not be deleted.');
end;

procedure CurStepChanged(Step: TSetupStep);
begin
  if Step = ssPostInstall then
  begin
    LeadToNew;
    DeleteOthers;
    if not HasWebView2 then
      GetWebView2;
  end;
end;

{ After an update, also one that failed: the old app is still there then. }
procedure DeinitializeSetup;
var
  Code: Integer;
  Start: String;
begin
  Start := ExpandConstant('{localappdata}\Programs\{#Name}\{#Program}.exe');
  if not FileExists(Start) then
    Start := ExpandConstant('{localappdata}\Programs\{#Name}\{#Before}.exe');
  if (ExpandConstant('{param:RESTARTAPP|0}') = '1') and FileExists(Start) then
    Exec(Start, '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;
