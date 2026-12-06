# Switching from SIPSorcery to libdatachannel

SIPSorcery (and its BouncyCastle dependency) accounts for roughly 10 MiB of the NativeAOT `Webmera.exe` binary and adds managed allocations on every SRTP/RTP packet. Replacing it with native `libdatachannel` built against MbedTLS cuts the binary by ~7–8 MiB, lowers CPU and GC load at 1080p60, and removes the `Makaretu.Dns.Multicast` trim warning.

## Scope

Only three files in `src/AppClient/App/src/WebRtc/` use SIPSorcery:

- `WebRtcReceiver.cs` — peer connection, ICE gathering, H.264 receive track (`64002a`, `42e02a`, `42e01f`), and session lifecycle.
- `ControlChannelBridge.cs` — single ordered `"control"` data channel for JSON messages.
- `RtcpFeedbackController.cs` — RFC 3550 jitter tracking, NACK, PLI, and 18 Mbps REMB feedback.

Everything else (`SignalingClient.cs`, `PairingHostClient.cs`, `SdpBitrateHelper.cs`, `MfH264Decoder.cs`, `CameraCompositor.cs`, and the UI) stays as is.

## Native build

Build a static-CRT (`/MT`) `datachannel.dll` for `win-x64` with `USE_MBEDTLS=ON`, `NO_WEBSOCKET=ON`, `NO_EXAMPLES=ON`, `NO_TESTS=ON`, and distribute it via GitHub Releases with `SHA256SUMS.txt` the same way as SharpCam and Native2WebForms.

Expose the ~25 `rtc.h` functions Webmera needs through `[LibraryImport]` and `[UnmanagedCallersOnly]` callbacks with `GCHandle` user pointers so it stays NativeAOT-safe. Drop `<PackageReference Include="SIPSorcery" />` from `src/AppClient/App/App.csproj` once the swap is complete.

## Things to watch

- **UDP receive buffer:** Check `libjuice`'s default Windows `SO_RCVBUF`; raise it to 4 MB if it is still 64–256 KB so 1080p60 bursts do not drop on Wi-Fi.
- **Raw RTP vs. built-in depacketizer:** If `libdatachannel`'s `H264RtpDepacketizer` consumes RTP headers before C# sees them, `RtcpFeedbackController` will not get sequence numbers for jitter and NACK. Either take raw RTP in C# with a small RFC 6184 FU-A/STAP-A depacketizer, or wire `libdatachannel`'s own RTCP/PLI/NACK handlers.
- **SDP profiles:** Check the generated H.264 `profile-level-id`, `packetization-mode=1`, and `level-asymmetry-allowed=1` lines on both Android Chrome and iOS Safari.
- **Teardown threading:** `libdatachannel` runs callbacks on its own thread pool. Unregister callbacks before calling `rtcDeletePeerConnection`, and never delete the peer connection synchronously from inside a callback.
