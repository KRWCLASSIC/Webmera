using System.Text;

namespace Webmera.App;

/// <summary>
/// Enhances local WebRTC offer SDP for high-bitrate LAN video streaming by setting
/// video bandwidth limits, Google WebRTC bitrate fmtp hints on H.264 codecs, and
/// RTCP feedback capabilities (NACK, PLI, REMB) for every offered video payload type.
/// </summary>
internal static class SdpBitrateHelper
{
    private const string BitrateBandwidthLine = "b=AS:20000";
    // Keep low min-bitrate floor (500 kbps) so 480p30/720p30 presets never fight a high floor while LAN auto/1080p60 still starts at 12 Mbps and caps at 20 Mbps
    private const string H264BitrateParams = ";x-google-min-bitrate=500;x-google-start-bitrate=12000;x-google-max-bitrate=20000";

    public static bool IsVideoRejectedInAnswer(string? answerSdp)
    {
        if (string.IsNullOrWhiteSpace(answerSdp)) return false;
        foreach (string raw in answerSdp.Split('\n'))
        {
            string line = raw.Trim();
            if (line.StartsWith("m=video 0 ", StringComparison.Ordinal))
                return true;
        }
        return false;
    }

    public static string EnhanceOfferSdp(string sdp)
    {
        if (string.IsNullOrWhiteSpace(sdp)) return sdp;

        string[] rawLines = sdp.Replace("\r\n", "\n").Split('\n');
        var lines = new List<string>(rawLines.Length + 16);
        foreach (string line in rawLines)
        {
            if (line.Length > 0)
                lines.Add(line);
        }

        int videoStart = -1;
        int videoEnd = lines.Count;
        for (int i = 0; i < lines.Count; i++)
        {
            if (lines[i].StartsWith("m=video ", StringComparison.Ordinal))
            {
                videoStart = i;
                for (int j = i + 1; j < lines.Count; j++)
                {
                    if (lines[j].StartsWith("m=", StringComparison.Ordinal))
                    {
                        videoEnd = j;
                        break;
                    }
                }
                break;
            }
        }

        if (videoStart < 0)
            return sdp;

        // Parse offered payload types from: m=video <port> <proto> <pt1> <pt2> ...
        string[] mParts = lines[videoStart].Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var videoPts = new List<string>();
        for (int i = 3; i < mParts.Length; i++)
            videoPts.Add(mParts[i]);

        // Discover H.264 payload types and existing RTCP feedback attributes inside m=video
        var h264Pts = new HashSet<string>(StringComparer.Ordinal);
        var existingRtcpFb = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        int existingBandwidthIdx = -1;
        int connectionLineIdx = -1;

        for (int i = videoStart + 1; i < videoEnd; i++)
        {
            string line = lines[i];

            if (line.StartsWith("c=", StringComparison.Ordinal) && connectionLineIdx < 0)
                connectionLineIdx = i;

            if (line.StartsWith("b=AS:", StringComparison.OrdinalIgnoreCase))
                existingBandwidthIdx = i;

            if (line.StartsWith("a=rtpmap:", StringComparison.OrdinalIgnoreCase))
            {
                int spaceIdx = line.IndexOf(' ');
                if (spaceIdx > 9)
                {
                    string pt = line[9..spaceIdx];
                    string codec = line[(spaceIdx + 1)..];
                    if (codec.StartsWith("H264/", StringComparison.OrdinalIgnoreCase))
                        h264Pts.Add(pt);
                }
            }
            else if (line.StartsWith("a=rtcp-fb:", StringComparison.OrdinalIgnoreCase))
            {
                existingRtcpFb.Add(line.Trim());
            }
        }

        // Rebuild the m=video section cleanly
        var enhanced = new List<string>(lines.Count + 16);
        for (int i = 0; i < videoStart; i++)
            enhanced.Add(lines[i]);

        bool insertedBandwidth = false;
        int insertBandwidthAfter = connectionLineIdx >= 0 ? connectionLineIdx : videoStart;

        for (int i = videoStart; i < videoEnd; i++)
        {
            string line = lines[i];

            if (i == existingBandwidthIdx)
            {
                enhanced.Add(BitrateBandwidthLine);
                insertedBandwidth = true;
                continue;
            }

            if (line.StartsWith("a=fmtp:", StringComparison.OrdinalIgnoreCase))
            {
                int spaceIdx = line.IndexOf(' ');
                if (spaceIdx > 7)
                {
                    string pt = line[7..spaceIdx];
                    if (h264Pts.Contains(pt) && !line.Contains("x-google-max-bitrate", StringComparison.OrdinalIgnoreCase))
                    {
                        line = line.TrimEnd(';') + H264BitrateParams;
                    }
                }
            }

            enhanced.Add(line);

            if (!insertedBandwidth && existingBandwidthIdx < 0 && i == insertBandwidthAfter)
            {
                enhanced.Add(BitrateBandwidthLine);
                insertedBandwidth = true;
            }
        }

        // Ensure nack, nack pli, and goog-remb exist for every offered video payload type
        foreach (string pt in videoPts)
        {
            AddFeedbackIfMissing(enhanced, existingRtcpFb, $"a=rtcp-fb:{pt} nack");
            AddFeedbackIfMissing(enhanced, existingRtcpFb, $"a=rtcp-fb:{pt} nack pli");
            AddFeedbackIfMissing(enhanced, existingRtcpFb, $"a=rtcp-fb:{pt} goog-remb");
        }

        for (int i = videoEnd; i < lines.Count; i++)
            enhanced.Add(lines[i]);

        var sb = new StringBuilder(sdp.Length + 256);
        foreach (string line in enhanced)
            sb.Append(line).Append("\r\n");

        return sb.ToString();
    }

    private static void AddFeedbackIfMissing(List<string> target, HashSet<string> existing, string fbLine)
    {
        if (existing.Add(fbLine))
            target.Add(fbLine);
    }
}
