; AICH FLOW installer (Inno Setup 6), created by Towhid (linkedin.com/in/towhidul-islam01). Build with:
;   scripts\build.ps1
; Installs per user (no admin needed), asks for a folder and the ElevenLabs API key,
; bundles Node, ffmpeg and AutoHotkey so it works on a PC with nothing else installed.
; Running a newer version over an older one keeps the key, settings, keyterms and history.

#define AppName "AICH FLOW"
#define AppVersion "0.4.1"

[Setup]
AppId={{8C3F2A91-5B7E-4D2C-9A61-3E0F7B4D2C18}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Towhid
AppPublisherURL=https://www.linkedin.com/in/towhidul-islam01
AppSupportURL=https://www.linkedin.com/in/towhidul-islam01
AppCopyright=Created by Towhid
VersionInfoCompany=Towhid
VersionInfoDescription={#AppName} Setup
DefaultDirName={localappdata}\{#AppName}
DisableDirPage=no
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=AICH-FLOW-Setup-{#AppVersion}
Compression=lzma2/max
LZMANumBlockThreads=4
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName={#AppName}
UninstallDisplayIcon={app}\app\aich-flow.ico
SetupIconFile=..\assets\aich-flow.ico
CloseApplications=no

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"
Name: "startup"; Description: "Start {#AppName} automatically when I sign in to Windows"

[Files]
Source: "..\app\core.mjs";          DestDir: "{app}\app"; Flags: ignoreversion
Source: "..\app\engine.mjs";        DestDir: "{app}\app"; Flags: ignoreversion
Source: "..\app\label.ahk";         DestDir: "{app}\app"; Flags: ignoreversion
Source: "..\app\toggle.mjs";        DestDir: "{app}\app"; Flags: ignoreversion
Source: "..\app\dashboard.mjs";     DestDir: "{app}\app"; Flags: ignoreversion
Source: "..\app\voice-hotkey.ahk";  DestDir: "{app}\app"; Flags: ignoreversion
Source: "..\app\keyterms.json";     DestDir: "{app}\app"; Flags: onlyifdoesntexist
Source: "..\assets\aich-flow.ico";  DestDir: "{app}\app"; Flags: ignoreversion
Source: "..\assets\aich-flow.svg";  DestDir: "{app}\app"; Flags: ignoreversion
Source: "..\runtime\node.exe";      DestDir: "{app}\runtime"; Flags: ignoreversion
Source: "..\runtime\ffmpeg.exe";    DestDir: "{app}\runtime"; Flags: ignoreversion
Source: "..\runtime\AutoHotkey64.exe"; DestDir: "{app}\runtime"; Flags: ignoreversion

[Dirs]
Name: "{app}\app\data"

[Icons]
Name: "{userprograms}\{#AppName}"; Filename: "{app}\runtime\AutoHotkey64.exe"; Parameters: """{app}\app\voice-hotkey.ahk"""; WorkingDir: "{app}\app"; IconFilename: "{app}\app\aich-flow.ico"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\runtime\AutoHotkey64.exe"; Parameters: """{app}\app\voice-hotkey.ahk"""; WorkingDir: "{app}\app"; IconFilename: "{app}\app\aich-flow.ico"; Tasks: desktopicon
Name: "{userstartup}\{#AppName}"; Filename: "{app}\runtime\AutoHotkey64.exe"; Parameters: """{app}\app\voice-hotkey.ahk"""; WorkingDir: "{app}\app"; IconFilename: "{app}\app\aich-flow.ico"; Tasks: startup

[Run]
Filename: "{app}\runtime\AutoHotkey64.exe"; Parameters: """{app}\app\voice-hotkey.ahk"""; WorkingDir: "{app}\app"; Description: "Start {#AppName} now"; Flags: postinstall nowait skipifsilent
Filename: "{app}\runtime\node.exe"; Parameters: """{app}\app\dashboard.mjs"""; WorkingDir: "{app}\app"; Description: "Open the dashboard"; Flags: postinstall nowait skipifsilent runhidden

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -Command ""Get-CimInstance Win32_Process | Where-Object {{ $_.ExecutablePath -like '{app}\runtime\*' } | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force }"""; Flags: runhidden waituntilterminated; RunOnceId: "StopVoiceHotkey"

[UninstallDelete]
Type: files; Name: "{app}\app\config.json"
Type: files; Name: "{app}\app\data\hotkey.txt"
Type: files; Name: "{app}\app\data\hotkey-alive.txt"
Type: files; Name: "{app}\app\data\last-result.txt"
Type: files; Name: "{app}\app\data\recorder.txt"
Type: files; Name: "{app}\app\data\stopped.txt"
Type: files; Name: "{app}\app\data\events.log"
Type: filesandordirs; Name: "{app}\app\data\jobs"

[Code]
var
  KeyPage: TInputQueryWizardPage;

procedure InitializeWizard;
begin
  KeyPage := CreateInputQueryPage(wpSelectDir,
    'ElevenLabs API key',
    'Paste your API key so transcription works straight away.',
    'Updating? Leave this empty: your saved key is kept.' + #13#10#13#10 +
    'New here? Get a key at elevenlabs.io, in your account under API keys (give it Speech to Text permission). ' +
    'You can also add it later in the dashboard, under Settings.');
  KeyPage.Add('API key:', True);
end;

function IsValidKey(const K: String): Boolean;
var
  I: Integer;
  C: Char;
begin
  Result := (Length(K) >= 20) and (Length(K) <= 200);
  if Result then
    for I := 1 to Length(K) do
    begin
      C := K[I];
      if not (((C >= 'a') and (C <= 'z')) or ((C >= 'A') and (C <= 'Z')) or ((C >= '0') and (C <= '9')) or (C = '_') or (C = '-')) then
      begin
        Result := False;
        Exit;
      end;
    end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = KeyPage.ID) and (Trim(KeyPage.Values[0]) <> '') and not IsValidKey(Trim(KeyPage.Values[0])) then
  begin
    MsgBox('That does not look like an ElevenLabs API key. Check you copied all of it, or leave the box empty and add it later.', mbError, MB_OK);
    Result := False;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  { Updating over a running copy would fail on locked files. Audio of an unfinished recording is recovered at the next start. }
  Exec('powershell.exe',
    '-NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like ''' + ExpandConstant('{app}') + '\runtime\*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultCode: Integer;
  Key: String;
begin
  if CurStep = ssPostInstall then
  begin
    Key := Trim(KeyPage.Values[0]);
    if Key <> '' then
      Exec(ExpandConstant('{app}\runtime\node.exe'),
        '"' + ExpandConstant('{app}\app\toggle.mjs') + '" --setup "' + Key + '"',
        ExpandConstant('{app}\app'), SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    if SuppressibleMsgBox('Also delete your dictation history and recordings?' + #13#10 + ExpandConstant('{app}\app\data'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
      DelTree(ExpandConstant('{app}'), True, True, True);
end;
