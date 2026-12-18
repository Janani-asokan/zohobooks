; Corpus360 fingerprint bridge -- the one thing a shop installs.
;
; What a shop owner does: download this file, double-click it, say Yes to Windows. That is the whole job. There is
; no folder to choose, no component to tick, no port to type, no window to leave open afterwards, and nothing to
; put in the Startup folder: the bridge is registered as a Windows service that starts with the machine.
;
; Mantra's driver: a fingerprint reader cannot work without it, and we are not licensed to hand it out. So the
; installer checks whether it is already there, and when it is not:
;   - if a copy of Mantra's own setup was placed in payload\ when this installer was built, it is run from here,
;     silently, and the shop sees one installer rather than two;
;   - otherwise Mantra's official download page is opened, with a page in Corpus360 saying exactly what to fetch.
; Dropping their setup into payload\ and rebuilding is all that stands between today's flow and a single click, so
; the day Mantra give written permission to redistribute, nothing here has to change.
;
; Build it with installer\build-installer.bat (needs Inno Setup 6).

#define AppName      "Corpus360 Fingerprint Bridge"
#define AppVersion   "2.0"
#define Publisher    "Aleta Software Labs Private Limited"
#define ServiceName  "Corpus360FingerprintBridge"
#define ExeName      "Corpus360Bridge.exe"

; Set at build time by build-installer.bat when a Mantra setup has been dropped into payload\.
#ifndef MantraSetup
  #define MantraSetup ""
#endif

[Setup]
AppId={{E2239302-8E8B-412E-9AEA-509D807B18BC}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#Publisher}
AppPublisherURL=https://corpus360lite.com
DefaultDirName={autopf}\Corpus360\FingerprintBridge
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableWelcomePage=no
; It registers a Windows service and writes to Program Files, so it needs administrator rights. This is the one
; Windows prompt the shop sees, and it is not something to engineer around.
PrivilegesRequired=admin
OutputDir=..\build
OutputBaseFilename=Corpus360-Fingerprint-Setup
Compression=lzma2
SolidCompression=yes
; 32-bit on purpose: the MFS100 libraries are 32-bit, so the service must be a 32-bit process.
ArchitecturesInstallIn64BitMode=
WizardStyle=modern
UninstallDisplayName={#AppName}
SetupLogging=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\build\{#ExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md";        DestDir: "{app}"; DestName: "README.txt"; Flags: ignoreversion
#if MantraSetup != ""
Source: "payload\{#MantraSetup}"; DestDir: "{tmp}"; Flags: deleteafterinstall
#endif

[Run]
; --- Mantra's driver, when it is missing and we were built with a copy of their setup ---
#if MantraSetup != ""
Filename: "{tmp}\{#MantraSetup}"; Parameters: "/VERYSILENT /NORESTART"; \
  StatusMsg: "Installing the fingerprint reader driver..."; \
  Flags: waituntilterminated; Check: not MantraDriverPresent
#endif

; --- our service ---
Filename: "{sys}\sc.exe"; Parameters: "create {#ServiceName} binPath= ""{app}\{#ExeName}"" start= auto DisplayName= ""{#AppName}"""; \
  Flags: runhidden waituntilterminated
Filename: "{sys}\sc.exe"; Parameters: "description {#ServiceName} ""Lets Corpus360 read the fingerprint scanner plugged into this computer. Listens on this computer only."""; \
  Flags: runhidden waituntilterminated
; Bring it back by itself if it ever falls over, so a shop is never left with a dead scanner at opening time.
Filename: "{sys}\sc.exe"; Parameters: "failure {#ServiceName} reset= 60 actions= restart/5000/restart/5000/restart/30000"; \
  Flags: runhidden waituntilterminated
Filename: "{sys}\sc.exe"; Parameters: "start {#ServiceName}"; \
  StatusMsg: "Starting the fingerprint service..."; Flags: runhidden waituntilterminated

[UninstallRun]
Filename: "{sys}\sc.exe"; Parameters: "stop {#ServiceName}";   Flags: runhidden waituntilterminated; RunOnceId: "StopBridge"
Filename: "{sys}\sc.exe"; Parameters: "delete {#ServiceName}"; Flags: runhidden waituntilterminated; RunOnceId: "DelBridge"

[Code]
const
  ServiceNameStr = '{#ServiceName}';

// Where Mantra's installer leaves the managed SDK. Kept in step with the list in MantraSdk.cs.
//
// Both Program Files folders are searched by hand. This installer runs 32-bit, because the MFS100 libraries
// are, and in 32-bit mode Inno resolves commonpf and commonpf32 to the SAME "Program Files (x86)" folder -- so
// a driver sitting in the plain "Program Files", which is where Mantra's own installer often puts it, would be
// missed and the shop sent off to download something they already have. commonpf64 only exists on 64-bit
// Windows, hence the IsWin64 guard.
//
// These are // comments on purpose: Pascal's brace comments do not nest, so a constant written in braces inside
// one ends it early -- which is exactly what broke this script once already.
function MantraDriverPresent(): Boolean;
var
  I, J: Integer;
  Roots: array[0..1] of String;
  Tails: array[0..3] of String;
  RootCount: Integer;
begin
  Roots[0] := ExpandConstant('{commonpf32}');
  RootCount := 1;
  if IsWin64 then
  begin
    Roots[1] := ExpandConstant('{commonpf64}');
    RootCount := 2;
  end;

  Tails[0] := '\Mantra\MFS100\Driver\MFS100Test';
  Tails[1] := '\Mantra\MFS100\Driver';
  Tails[2] := '\Mantra\MFS100';
  Tails[3] := '\Mantra\MFS100 Client Service';

  Result := False;
  for I := 0 to RootCount - 1 do
    for J := 0 to 3 do
      if FileExists(Roots[I] + Tails[J] + '\MANTRA.MFS100.dll') then
      begin
        Log('Mantra SDK found at ' + Roots[I] + Tails[J]);
        Result := True;
        Exit;
      end;
  Log('No Mantra SDK in either Program Files folder.');
end;

{ An older bridge may be running and holding the exe open, so it goes before anything is copied over it. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop ' + ServiceNameStr, '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\sc.exe'), 'delete ' + ServiceNameStr, '', SW_HIDE, ewWaitUntilTerminated, Code);
  { sc returns before the service control manager has finished letting go of the file. }
  Sleep(2000);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    if not MantraDriverPresent() then
    begin
      { Nothing was bundled and the driver is absent: say so plainly and take them to the official download.
        The Corpus360 setup page keeps checking in the background and carries on by itself once it appears. }
      MsgBox('Corpus360 is installed.' + #13#10#13#10 +
             'The fingerprint reader also needs Mantra''s own driver, which only Mantra may distribute. ' +
             'Their download page will open now -- install "MFS100 Driver", then go back to Corpus360.' + #13#10#13#10 +
             'Corpus360 will notice the reader by itself once the driver is in.',
             mbInformation, MB_OK);
      ShellExec('open', 'https://download.mantratecapp.com/Index/Driver', '', '', SW_SHOW, ewNoWait, Code);
    end;
  end;
end;
