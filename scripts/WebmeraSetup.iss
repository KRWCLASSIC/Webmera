; Webmera Windows Inno Setup Script
#define MyAppName "Webmera"
#ifndef MyAppVersion
#error MyAppVersion must be passed from root package.json (run: npm run build -- os:windows target:installer conf:release)
#endif
#ifndef VersionInfoVersion
#define VersionInfoVersion MyAppVersion + ".0"
#endif
#ifndef SourceDir
#define SourceDir "..\dist\release\app"
#endif
#ifndef OutputDir
#define OutputDir "..\dist\release\installer"
#endif
#ifndef OutputFilename
#define OutputFilename "Webmera-v" + MyAppVersion + "-win-x64-Setup"
#endif
#define MyAppPublisher "KRWCLASSIC"
#define MyAppURL "https://github.com/KRWCLASSIC/Webmera"
#define MyAppExeName "Webmera.exe"
#define MyAppMutex "Local\Webmera_SingleInstance_v1"

[Setup]
AppId={{B7E4A912-3D5C-4F81-9E2A-7C6B1D04E853}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} v{#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
AppContact={#MyAppPublisher}
AppCopyright=Copyright (C) 2026 {#MyAppPublisher}
VersionInfoDescription=Webmera - Turn your phone into a low-latency PC webcam
VersionInfoProductName={#MyAppName}
VersionInfoCompany={#MyAppPublisher}
VersionInfoCopyright=Copyright (C) 2026 {#MyAppPublisher}
VersionInfoVersion={#VersionInfoVersion}
DefaultDirName={autopf}\{#MyAppName}
DisableProgramGroupPage=yes
UsePreviousAppDir=yes
UsePreviousGroup=yes
UsePreviousTasks=yes
OutputDir={#OutputDir}
OutputBaseFilename={#OutputFilename}
SetupIconFile=..\assets\webmera.ico
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
UninstallDisplayIcon={app}\{#MyAppExeName}
AppMutex={#MyAppMutex}
CloseApplications=yes
CloseApplicationsFilter={#MyAppExeName}
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "installdriver"; Description: "Install virtual camera driver (required for Discord, OBS, Teams, etc.)"; GroupDescription: "Virtual Camera:"
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Additional shortcuts:"; Flags: unchecked

[Files]
Source: "{#SourceDir}\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
; Admin (All Users) install: setup is already elevated, install/refresh the SharpCam virtual camera driver directly without extra UAC.
Filename: "{app}\{#MyAppExeName}"; Parameters: "--install-camera"; StatusMsg: "Installing virtual camera driver..."; Flags: runhidden waituntilterminated; Tasks: installdriver; Check: IsAdminInstallMode

; Per-user (Current User) interactive install: elevate once to install the SharpCam virtual camera driver (skipped during silent auto-updates so updates remain zero-UAC).
Filename: "{app}\{#MyAppExeName}"; Parameters: "--install-camera"; Verb: "runas"; StatusMsg: "Installing virtual camera driver..."; Flags: shellexec runhidden waituntilterminated skipifsilent; Tasks: installdriver; Check: not IsAdminInstallMode

; Interactive Finish checkbox: always launch unelevated so Media Foundation virtual camera is visible to user apps (Discord, Chrome, OBS).
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent runasoriginaluser

; Silent auto-update relaunch (only when Webmera passed /RELAUNCH or /RELAUNCHTRAY).
Filename: "{app}\{#MyAppExeName}"; Parameters: "--tray"; Flags: nowait runasoriginaluser; Check: ShouldRelaunchTray
Filename: "{app}\{#MyAppExeName}"; Flags: nowait runasoriginaluser; Check: ShouldRelaunchNormal

[UninstallRun]
; Cleanly remove the SharpCam virtual camera driver if installed.
Filename: "{app}\{#MyAppExeName}"; Parameters: "--uninstall-camera"; Flags: runhidden waituntilterminated; RunOnceId: "UninstallWebmeraCamera"; Check: IsAdminInstallMode and IsDriverInstalled
Filename: "{app}\{#MyAppExeName}"; Parameters: "--uninstall-camera"; Verb: "runas"; Flags: shellexec runhidden waituntilterminated; RunOnceId: "UninstallWebmeraCamera"; Check: (not IsAdminInstallMode) and IsDriverInstalled

[Code]
function HasParam(const Name: string): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
  begin
    if CompareText(ParamStr(I), Name) = 0 then
    begin
      Result := True;
      Exit;
    end;
  end;
end;

function ShouldRelaunchTray(): Boolean;
begin
  Result := HasParam('/RELAUNCHTRAY');
end;

function ShouldRelaunchNormal(): Boolean;
begin
  Result := HasParam('/RELAUNCH') and (not HasParam('/RELAUNCHTRAY'));
end;

function IsDriverInstalled(): Boolean;
begin
  Result := FileExists(ExpandConstant('{commonappdata}\Webmera\driver\sharpcam.dll'));
end;

function PrepareToInstall(var NeedsRestart: Boolean): string;
var
  ExePath: string;
  ResultCode: Integer;
  Attempts: Integer;
begin
  Result := '';
  ExePath := ExpandConstant('{app}\{#MyAppExeName}');
  if CheckForMutexes('{#MyAppMutex}') and FileExists(ExePath) then
  begin
    Exec(ExePath, '--quit', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Attempts := 0;
    while CheckForMutexes('{#MyAppMutex}') and (Attempts < 30) do
    begin
      Sleep(150);
      Attempts := Attempts + 1;
    end;
  end;
end;
