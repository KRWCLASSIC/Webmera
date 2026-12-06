# Webmera

<div align="center">

<img src="assets/webmera-logo.svg" alt="Webmera logo" width="96">

Turn your phone into a low-latency wireless webcam for Windows.

[![Release](https://img.shields.io/github/v/release/KRWCLASSIC/Webmera?include_prereleases)](https://github.com/KRWCLASSIC/Webmera/releases)
[![Downloads](https://img.shields.io/github/downloads/KRWCLASSIC/Webmera/total.svg)](https://github.com/KRWCLASSIC/Webmera/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![.NET 10](https://img.shields.io/badge/.NET-10.0-512BD4.svg)](https://dotnet.microsoft.com/)
[![NativeAOT](https://img.shields.io/badge/Runtime-NativeAOT-success.svg)]()
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64-lightgrey.svg)]()

</div>

---

Webmera streams your phone's camera to your PC over your local Wi-Fi and shows up in Windows as a webcam called Webmera, so Discord, OBS, Zoom and other apps can use it. The phone needs no app, only a browser. The virtual camera is provided by [SharpCam](https://github.com/KRWCLASSIC/SharpCam).

Video never leaves your network: phone and PC connect directly, with no STUN or TURN server. The signaling server (hosted at `webmera.krwclassic.com`, or your own) only relays the connection setup and pairing requests.

## Getting started

1. Download the installer from [Releases](https://github.com/KRWCLASSIC/Webmera/releases) and run it. It offers to install the virtual camera, which needs administrator permission once.
2. Start Webmera, put your phone on the same Wi-Fi network as the PC, scan the QR code and allow camera access. Streaming starts on its own.
3. Pick the camera named Webmera in Discord, OBS, Zoom or any other app.

Scanned phones are paired, so next time you can reconnect from the phone page in one tap without a QR code.

Do not run Webmera as administrator: Windows applications may not list a camera that an elevated process provides.

## Features

- Quality presets from 480p30 up to 1080p60, or Auto for the most the lens and the network allow.
- Front and back lens, flash, mirror, rotate, fit or fill, pause and resume, and a ring light that turns the phone screen into a light.
- Paired phones reconnect in one tap.
- Tray icon, start with Windows and start in the tray. While no phone is connected or the stream is paused, the camera shows a status card.
- Diagnostics (resolution, frame rate, bitrate, codec, latency, jitter) and a session log on the phone and on the PC.
- Updates from GitHub Releases, optionally installed silently while you are not streaming.
- Light and dark themes with accent colors, in English, Spanish, Japanese and Polish.
- One NativeAOT executable with the interface embedded.

## Compatibility

| System | Status | Notes |
| :--- | :---: | :--- |
| Windows 11 x64 | ✅ | Tested on Windows 11 (25H2). Camera through Media Foundation. |
| Windows 10 x64 | ❓ | Camera through the DirectShow backend of SharpCam. Not verified in real applications yet. |
| Linux x64 | ✅ | API server only. There is no Linux desktop app yet. |

The phone needs a browser with camera and WebRTC support, and the page has to be served over HTTPS.

## Self-hosting

The server is a single NativeAOT executable that serves the phone page and relays signaling. With no configuration it listens on `127.0.0.1:5080`, meant for a reverse proxy on the same machine.

```sh
./Webmera.Api.elf        # Webmera.Api.exe on Windows
```

## Building from source

Requirements: Node.js, the .NET 10 SDK with the Visual Studio C++ build tools, Inno Setup 6 for the installer, and WSL with the .NET 10 SDK and clang for the Linux server. SharpCam and Native2WebForms release packages are fetched and SHA-256 verified automatically on build.

```powershell
npm install

npm run build -- os:windows target:appclient conf:release   # dist\release\app\Webmera.exe
npm run build -- os:windows target:installer conf:release   # dist\release\installer\
npm run build -- os:windows target:webclient conf:release   # dist\release\server\win-x64\
npm run build -- os:linux target:webclient conf:release     # dist/release/server/linux-x64/Webmera.Api.elf
```

`npm run help` lists every target.

## Documentation

- [Hosting the server](docs/hosting.md)
- [nginx](docs/nginx.md)
- [Roadmap](docs/roadmap.md)

## License

MIT, see [LICENSE](LICENSE).
