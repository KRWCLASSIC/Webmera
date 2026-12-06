using System.Buffers.Binary;
using System.Diagnostics;
using SIPSorcery.Net;

namespace Webmera.App;

/// <summary>
/// Manages LAN video transport quality controls on an <see cref="RTCPeerConnection"/>:
/// 4 MB UDP socket receive buffer, instant Generic NACK on small RTP gaps (2..8),
/// throttled PLI on burst packet loss (>8), RFC 3550 interarrival jitter tracking,
/// and periodic 18 Mbps RTCP REMB feedback.
/// </summary>
internal sealed class RtcpFeedbackController
{
    private const int UdpReceiveBufferBytes = 4 * 1024 * 1024;
    private const long BurstPliMinIntervalMs = 250;
    private const double VideoClockHz = 90_000.0;

    // 18_000_000 bps = 140625 * 2^7 (RFC draft-alvestrand-rmcat-remb)
    private const int RembExp = 7;
    private const int RembMantissa = 140_625;

    private readonly object _seqLock = new();
    private bool _hasLastSeq;
    private ushort _lastSeq;
    private uint _observedRemoteSsrc;
    private bool _hasJitterRef;
    private uint _lastRtpTimestamp;
    private double _lastArrivalRtpUnits;
    private double _jitterRtpUnits;
    private int _packetsLost;
    private long _lastPliTickMs;
    private bool _socketConfigured;

    public int PacketsLost => Volatile.Read(ref _packetsLost);

    public double? JitterMs
    {
        get
        {
            lock (_seqLock)
            {
                if (!_hasJitterRef) return null;
                return Math.Round(_jitterRtpUnits / (VideoClockHz / 1000.0), 1);
            }
        }
    }

    public void Reset()
    {
        lock (_seqLock)
        {
            _hasLastSeq = false;
            _lastSeq = 0;
            _observedRemoteSsrc = 0;
            _hasJitterRef = false;
            _lastRtpTimestamp = 0;
            _lastArrivalRtpUnits = 0;
            _jitterRtpUnits = 0;
            _lastPliTickMs = 0;
            _socketConfigured = false;
            Interlocked.Exchange(ref _packetsLost, 0);
        }
    }

    public bool ConfigureSocket(RTCPeerConnection pc)
    {
        if (_socketConfigured) return true;
        try
        {
            var rtpSocket = pc.GetRtpChannel()?.RtpSocket;
            if (rtpSocket is null) return false;

            rtpSocket.ReceiveBufferSize = UdpReceiveBufferBytes;
            _socketConfigured = true;
            AppLog.Info($"[WebRTC] UDP RTP socket ReceiveBufferSize set to {rtpSocket.ReceiveBufferSize} bytes");
            return true;
        }
        catch (Exception ex)
        {
            AppLog.Warn($"[WebRTC] Failed to configure UDP RTP ReceiveBufferSize: {ex.Message}");
            return false;
        }
    }

    public void HandleRtpPacket(
        RTCPeerConnection pc,
        SDPMediaTypesEnum mediaType,
        RTPPacket pkt,
        Action onBurstLoss)
    {
        if (mediaType != SDPMediaTypesEnum.video || pkt?.Header is null)
            return;

        uint ssrc = pkt.Header.SyncSource;
        ushort seq = pkt.Header.SequenceNumber;
        uint rtpTs = pkt.Header.Timestamp;
        double arrivalRtpUnits = Stopwatch.GetTimestamp() * (VideoClockHz / Stopwatch.Frequency);

        ushort diff;
        ushort missingPid = 0;
        ushort blp = 0;
        bool sendNack = false;
        bool isBurstLoss = false;

        lock (_seqLock)
        {
            // Reset sequence & jitter state cleanly if the sender switches video SSRC mid-session
            if (ssrc != 0 && _observedRemoteSsrc != 0 && ssrc != _observedRemoteSsrc)
            {
                _observedRemoteSsrc = ssrc;
                _hasLastSeq = true;
                _lastSeq = seq;
                _hasJitterRef = true;
                _lastRtpTimestamp = rtpTs;
                _lastArrivalRtpUnits = arrivalRtpUnits;
                _jitterRtpUnits = 0;
                return;
            }
            if (ssrc != 0) _observedRemoteSsrc = ssrc;

            // RFC 3550 Section 6.4.1 interarrival jitter estimator
            if (!_hasJitterRef)
            {
                _hasJitterRef = true;
                _lastRtpTimestamp = rtpTs;
                _lastArrivalRtpUnits = arrivalRtpUnits;
            }
            else
            {
                int tsDelta = unchecked((int)(rtpTs - _lastRtpTimestamp));
                double transitDelta = (arrivalRtpUnits - _lastArrivalRtpUnits) - tsDelta;
                double d = Math.Abs(transitDelta);
                // Guard against large timestamp jumps (e.g., pause/resume)
                if (d < VideoClockHz)
                    _jitterRtpUnits += (d - _jitterRtpUnits) / 16.0;
                _lastRtpTimestamp = rtpTs;
                _lastArrivalRtpUnits = arrivalRtpUnits;
            }

            if (!_hasLastSeq)
            {
                _hasLastSeq = true;
                _lastSeq = seq;
                return;
            }

            diff = (ushort)(seq - _lastSeq);
            if (diff == 0 || diff >= 0x8000)
            {
                // Duplicate or late/retransmitted packet
                return;
            }

            if (diff == 1)
            {
                _lastSeq = seq;
                return;
            }

            int missingCount = diff - 1;
            Interlocked.Add(ref _packetsLost, missingCount);

            if (diff <= 8)
            {
                missingPid = (ushort)(_lastSeq + 1);
                blp = (ushort)((1 << (diff - 2)) - 1);
                _lastSeq = seq;
                sendNack = true;
            }
            else
            {
                _lastSeq = seq;
                isBurstLoss = true;
            }
        }

        if (sendNack)
        {
            try
            {
                uint remoteSsrc = GetRemoteSsrc(pc);
                uint localSsrc = pc.VideoLocalTrack?.Ssrc ?? 0;
                if (remoteSsrc != 0)
                {
                    var nack = new RTCPFeedback(localSsrc, remoteSsrc, RTCPFeedbackTypesEnum.NACK, missingPid, blp);
                    pc.SendRtcpFeedback(SDPMediaTypesEnum.video, nack);
                }
            }
            catch { }
        }
        else if (isBurstLoss)
        {
            onBurstLoss();
            RequestPli(pc, BurstPliMinIntervalMs);
        }
    }

    public void RequestPli(RTCPeerConnection pc, long minIntervalMs = 0)
    {
        long now = Environment.TickCount64;
        if (minIntervalMs > 0)
        {
            long prev = Volatile.Read(ref _lastPliTickMs);
            if (now - prev < minIntervalMs)
                return;
        }
        Volatile.Write(ref _lastPliTickMs, now);

        try
        {
            uint remoteSsrc = GetRemoteSsrc(pc);
            uint localSsrc = pc.VideoLocalTrack?.Ssrc ?? 0;
            if (remoteSsrc != 0)
            {
                var pli = new RTCPFeedback(localSsrc, remoteSsrc, PSFBFeedbackTypesEnum.PLI);
                pc.SendRtcpFeedback(SDPMediaTypesEnum.video, pli);
            }
        }
        catch { }
    }

    /// <summary>
    /// Sends a 24-byte RFC/draft-alvestrand-rmcat-remb RTCP REMB packet advertising
    /// 18 Mbps receiver bandwidth so the sender ramps up rapidly on LAN.
    /// </summary>
    public void SendRemb(RTCPeerConnection pc)
    {
        try
        {
            uint mediaSsrc = GetRemoteSsrc(pc);
            if (mediaSsrc == 0) return;

            uint senderSsrc = pc.VideoLocalTrack?.Ssrc ?? 0;
            byte[] remb = new byte[24];
            remb[0] = 0x8F; // V=2, P=0, FMT=15 (AFB)
            remb[1] = 206;  // PT=206 (PSFB)
            remb[2] = 0x00;
            remb[3] = 0x05; // Length = 5 (6 x 32-bit words - 1 = 24 bytes)

            BinaryPrimitives.WriteUInt32BigEndian(remb.AsSpan(4, 4), senderSsrc);
            // Bytes 8..11: Media source SSRC = 0 (per draft-alvestrand-rmcat-remb)
            remb[12] = (byte)'R';
            remb[13] = (byte)'E';
            remb[14] = (byte)'M';
            remb[15] = (byte)'B';
            remb[16] = 1; // Num SSRCs
            remb[17] = (byte)((RembExp << 2) | ((RembMantissa >> 16) & 0x03));
            remb[18] = (byte)((RembMantissa >> 8) & 0xFF);
            remb[19] = (byte)(RembMantissa & 0xFF);
            BinaryPrimitives.WriteUInt32BigEndian(remb.AsSpan(20, 4), mediaSsrc);

            pc.SendRtcpRaw(SDPMediaTypesEnum.video, remb);
        }
        catch { }
    }

    private uint GetRemoteSsrc(RTCPeerConnection pc)
    {
        uint trackSsrc = pc.VideoRemoteTrack?.Ssrc ?? 0;
        if (trackSsrc != 0) return trackSsrc;
        lock (_seqLock) return _observedRemoteSsrc;
    }
}
