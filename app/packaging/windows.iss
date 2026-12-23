; The native app's Windows installer, compiled by windows.mjs (docs/product/desktop-core.md#packages). For one user, without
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
UninstallDisplayIcon={app}\{#Name}.exe
UninstallDisplayName={#Name}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
; It waits for the app by itself (PrepareToInstall), and never ends it: a task may be running.
CloseApplications=no

[Files]
Source: "{#From}\{#Version}\*"; DestDir: "{app}\{#Version}"; Flags: recursesubdirs createallsubdirs ignoreversion
; Last.
Source: "{#From}\{#Name}.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{app}\{#Name}.exe"; AppUserModelID: "com.neuralgtr.native"

[Run]
Filename: "{app}\{#Name}.exe"; Description: "{cm:LaunchProgram,{#Name}}"; Flags: nowait postinstall skipifsilent

[Registry]
; Written by the app when the user has it start at login; only taken away here.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "com.neuralgtr.native"; Flags: uninsdeletevalue dontcreatekey
; Links that open the app. It takes one only when nothing is beside it in the command.
Root: HKCU; Subkey: "Software\Classes\neuralgtr-native"; ValueType: string; ValueData: "URL:{#Name}"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\neuralgtr-native"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\neuralgtr-native\shell\open\command"; ValueType: string; ValueData: """{app}\{#Name}.exe"" ""%1"""

[UninstallDelete]
; Only what installers put here: the user's data is elsewhere and stays.
Type: filesandordirs; Name: "{app}\{#Version}"
Type: dirifempty; Name: "{app}"

[Code]
function AppFile: String;
begin
  Result := ExpandConstant('{app}\{#Name}.exe');
end;

{ Windows lets no one write to a program that runs. }
function Running: Boolean;
var
  F: TFileStream;
begin
  Result := False;
  if FileExists(AppFile) then
    try
      F := TFileStream.Create(AppFile, fmOpenReadWrite);
      F.Free;
    except
      Result := True;
    end;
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

procedure CurStepChanged(Step: TSetupStep);
begin
  if Step = ssPostInstall then
    DeleteOthers;
end;

{ After an update, also one that failed: the old app is still there then. }
procedure DeinitializeSetup;
var
  Code: Integer;
begin
  if (ExpandConstant('{param:RESTARTAPP|0}') = '1') and FileExists(ExpandConstant('{localappdata}\Programs\{#Name}\{#Name}.exe')) then
    Exec(ExpandConstant('{localappdata}\Programs\{#Name}\{#Name}.exe'), '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;
