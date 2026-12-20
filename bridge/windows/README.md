# Corpus360 fingerprint bridge (Mantra MFS100, Windows)

A web page cannot talk to a USB fingerprint reader — no browser can. Something native has to sit between
them. This is that piece: a small program that reads the MFS100 and answers on `http://localhost:8004/`,
in the same shape Mantra's own "MFS100 Client Service" uses, so the Corpus360 kiosk and the
**Attendance → My fingerprint** screen work with it unchanged.

**Nothing to install.** It is built with the C# compiler that is already part of Windows 10 and 11.

## What you need

- A Windows PC or laptop with the **MFS100 driver** already installed (you have this if Mantra's
  *MFS100 Test Application* can read your finger).
- The MFS100 plugged in.

## Setting it up, once

1. Copy this `windows` folder somewhere easy, such as `C:\Corpus360Bridge`.
2. Open the Mantra driver folder, usually:
   `C:\Program Files\Mantra\MFS100\Driver\MFS100Test\`
3. Copy these files from there into the folder from step 1, next to `build.bat`:
   - `MANTRA.MFS100.dll`
   - `MFS100Dll.dll`
   - `iengine_ansi_iso.dll`
   - any other `.dll` in that folder — copying them all is fine and safest
4. Double-click **`build.bat`**. It takes a second or two and makes `Corpus360Bridge.exe`.
5. Double-click **`start-bridge.bat`**. Leave that black window open.

A window that says `Reader ready: Mantra MFS100 (…)` means you are done. Go to the kiosk page or
**Attendance → My fingerprint** and register a finger.

## Running it every day

The reader only works while the bridge window is open. On the shop's kiosk PC, put a shortcut to
`start-bridge.bat` in the Startup folder so it comes up with Windows:

1. Press `Windows`+`R`, type `shell:startup`, press Enter.
2. Copy a shortcut to `start-bridge.bat` into the folder that opens.

## If something is wrong

**"Could not listen on port 8004"** — Mantra's own MFS100 Client Service is already running and using that
port. If it is running you do not need this bridge at all; the app talks to it directly. Otherwise stop
that service and start the bridge again.

**"Reader not ready: No fingerprint reader found"** — the MFS100 is unplugged, or the driver is not
installed. Check that Mantra's *MFS100 Test Application* can read a finger; if it cannot, fix that first.

**The build complains it cannot find `MANTRA.MFS100.dll`** — step 3 was missed, or the files went into the
wrong folder. They must sit next to `build.bat`.

**The page still says it cannot reach the scanner** — reload the page after starting the bridge. The page
looks for the reader when it opens.

## What it does and does not do

- It listens on this computer only (the loopback address). Nothing on your network or the internet can
  reach the reader through it.
- Fingerprint templates pass through memory and are gone when the reply is written. Nothing is saved to
  disk and nothing is logged.
- Matching happens inside this program, so looking a finger up against a whole shop's staff is one call
  rather than one call per person.

## For developers

`Program.cs` is a single file, deliberately written to compile with the in-box C# compiler
(`%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe`), so a shop needs no SDK and no downloads.

It must be built and run **32-bit** (`/platform:x86`): the MFS100's own libraries are 32-bit.

Calls, all under `/mfs100/`:

| Call | Takes | Gives back |
|---|---|---|
| `GET info` | — | `ErrorCode`, `Make`, `Model`, `SerialNo`, `Identify: true`, `Paired` |
| `POST capture` | `Quality`, `TimeOut`, `Sign` | `IsoTemplate` (base64), `Quality`, `Nfiq`, and with `Sign` also `Hash`, `ConnectorId`, `Ts`, `Sig` |
| `POST pair` | `Code` (six digits), `Base` | `Paired`, `ConnectorId` |
| `POST verify` | `ProbTemplate`, `GalleryTemplate` | `Status`, `Score` |
| `POST identify` | `ProbTemplate`, `Gallery[{ThumbId,Template}]` | `Status`, `ThumbId`, `Score`, `Compared` |

`pair` and the signing half of `capture` are what let the server believe a reading at all (`Pairing.cs`). The
owner presses **Pair this computer** in Attendance → Thumb scanner; the page asks Corpus360 for a six-digit
code and hands it straight to this service, which exchanges it for a 32-byte key and keeps it in
`%PROGRAMDATA%\Corpus360\connector.dat`, encrypted with Windows DPAPI at machine scope. Every signed capture
then carries `HMAC-SHA256(key, ConnectorId | SerialNo | Hash | Ts)`. The key never passes through a browser, so
a page cannot forge a reading — without this, "fingerprint required" could be walked around from the developer
tools. A reading is good for two minutes.

`identify` is ours, not Mantra's: their SDK has only the 1:1 `MatchISO`, so a 1:N lookup has to be a loop,
and it belongs in here rather than over HTTP. `src/lib/thumbScanner.ts` uses it when `info` reports
`Identify: true`, and falls back to batched `verify` calls against Mantra's own service.
