using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace Webmera.App;

internal sealed record CreateSessionResult(
    bool IsRateLimited,
    string? Sid,
    string? HostToken,
    long CooldownMs,
    long RetryAfterMs,
    int Violations);

/// <summary>
/// HTTP client for Webmera signaling: session creation (POST /api/session),
/// answer polling (GET /api/session/{sid}/answer), and 429 cooldown parsing.
/// </summary>
internal static class SignalingClient
{
    private const int AnswerPollIntervalMs = 500;

    private static readonly HttpClient Http = new()
    {
        Timeout = TimeSpan.FromSeconds(10),
    };

    public static string NormalizeServerUrl(string url) => url.Trim().TrimEnd('/');

    public static async Task<CreateSessionResult> CreateSessionAsync(
        string serverUrl,
        string offerSdp,
        CancellationToken ct)
    {
        string reqBody = JsonSerializer.Serialize(
            new SignalingOfferReq(offerSdp),
            AppJsonContext.Default.SignalingOfferReq);

        using var postContent = new StringContent(reqBody, Encoding.UTF8, "application/json");
        using var createRes = await Http.PostAsync($"{serverUrl}/api/session", postContent, ct);

        if (createRes.StatusCode == HttpStatusCode.TooManyRequests)
        {
            long retryMs = 10_000;
            int violations = 1;
            try
            {
                string errJson = await createRes.Content.ReadAsStringAsync(ct);
                var cd = JsonSerializer.Deserialize(errJson, AppJsonContext.Default.SignalingCooldownRes);
                if (cd?.RetryAfterMs is > 0) retryMs = cd.RetryAfterMs.Value;
                if (cd?.Violations is > 0) violations = cd.Violations.Value;
            }
            catch { }

            return new CreateSessionResult(
                IsRateLimited: true,
                Sid: null,
                HostToken: null,
                CooldownMs: retryMs,
                RetryAfterMs: retryMs,
                Violations: violations);
        }

        if (!createRes.IsSuccessStatusCode)
            throw new HttpRequestException($"HTTP {(int)createRes.StatusCode}");

        string createJson = await createRes.Content.ReadAsStringAsync(ct);
        var created = JsonSerializer.Deserialize(createJson, AppJsonContext.Default.SignalingCreateRes);
        if (string.IsNullOrEmpty(created?.Sid) || string.IsNullOrEmpty(created.HostToken))
            throw new InvalidOperationException("Invalid session response from signaling server.");

        long cooldownMs = created.CooldownMs is > 0 ? created.CooldownMs.Value : 5000;
        return new CreateSessionResult(
            IsRateLimited: false,
            Sid: created.Sid,
            HostToken: created.HostToken,
            CooldownMs: cooldownMs,
            RetryAfterMs: 0,
            Violations: 0);
    }

    public static async Task<string?> PollAnswerAsync(
        string serverUrl,
        string sid,
        string hostToken,
        long expiresAtMs,
        Func<bool> isActive,
        CancellationToken ct)
    {
        string url = $"{serverUrl}/api/session/{Uri.EscapeDataString(sid)}/answer";

        while (isActive() && !ct.IsCancellationRequested && Environment.TickCount64 < expiresAtMs)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Add("X-Host-Token", hostToken);
            req.Headers.CacheControl = new CacheControlHeaderValue { NoStore = true };

            using var pollRes = await Http.SendAsync(req, ct);
            if (!isActive() || ct.IsCancellationRequested) return null;

            if (pollRes.StatusCode == HttpStatusCode.OK)
            {
                string ansJson = await pollRes.Content.ReadAsStringAsync(ct);
                var ans = JsonSerializer.Deserialize(ansJson, AppJsonContext.Default.SignalingAnswerRes);
                return ans?.Answer;
            }

            if (pollRes.StatusCode == HttpStatusCode.NotFound)
                return null;

            if (pollRes.StatusCode == HttpStatusCode.TooManyRequests)
            {
                await Task.Delay(2500, ct);
                continue;
            }

            await Task.Delay(AnswerPollIntervalMs, ct);
        }

        return null;
    }
}
