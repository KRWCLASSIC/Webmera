# Roadmap

What is planned for Webmera.

## Planned

- [ ] USB camera connection mode (phone over USB cable in addition to local Wi-Fi, e.g. Android ADB reverse tunnel).
- [ ] Verify the virtual camera on Windows 10 (DirectShow backend) in real applications.
- [ ] Replace SIPSorcery with libdatachannel to cut the size of `Webmera.exe` and the CPU and GC load while streaming.
  The details are in the [plan](libdatachannel-plan.md).
- [ ] Linux desktop app. The API server already runs on Linux x64, the desktop app is Windows-only today.
