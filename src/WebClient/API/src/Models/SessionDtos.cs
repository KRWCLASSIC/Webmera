using System.Text.Json.Serialization;

namespace Webmera.Api;

internal sealed record CreateSessionRequest(string? Offer);

internal sealed record CreateSessionResponse(string Sid, string HostToken, long CooldownMs);

internal sealed record CooldownErrorResponse(long RetryAfterMs, int Violations);

internal sealed record OfferResponse(string Offer, bool NetworkMismatch = false);

internal sealed record AnswerRequest(string? Answer);

internal sealed record AnswerResponse(string Answer);

// Persistent pairing DTOs (stateless in-memory rendezvous; secrets never stored on disk)
internal sealed record PairRegistrationItem(string? PairId, string? SecretHash);

internal sealed class PairHostWsMessage
{
    public string? Type { get; set; }
    public string? HostId { get; set; }
    public string? HostAuthHash { get; set; }
    public bool? Busy { get; set; }
    public List<PairRegistrationItem>? Pairs { get; set; }
    public string? ReqId { get; set; }
    public string? Offer { get; set; }
    public string? ActivePairId { get; set; }
}

internal sealed record PairServerWsKnock(string Type, string ReqId, string PairId);

internal sealed record PairServerWsSession(string Type, string ReqId, string Sid, string HostToken);

internal sealed record PairStatusQueryItem(string? HostId, string? PairId, string? SecretHash);

internal sealed record PairStatusRequest(List<PairStatusQueryItem>? Items);

internal sealed record PairStatusResponse(Dictionary<string, string> Statuses);

internal sealed record PairConnectRequest(string? HostId);

internal sealed record PairConnectResponse(string Sid, string Offer, bool NetworkMismatch = false);

internal sealed record PairErrorResponse(string Reason);

[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    PropertyNameCaseInsensitive = true)]
[JsonSerializable(typeof(CreateSessionRequest))]
[JsonSerializable(typeof(CreateSessionResponse))]
[JsonSerializable(typeof(CooldownErrorResponse))]
[JsonSerializable(typeof(OfferResponse))]
[JsonSerializable(typeof(AnswerRequest))]
[JsonSerializable(typeof(AnswerResponse))]
[JsonSerializable(typeof(PairHostWsMessage))]
[JsonSerializable(typeof(PairServerWsKnock))]
[JsonSerializable(typeof(PairServerWsSession))]
[JsonSerializable(typeof(PairStatusRequest))]
[JsonSerializable(typeof(PairStatusResponse))]
[JsonSerializable(typeof(PairConnectRequest))]
[JsonSerializable(typeof(PairConnectResponse))]
[JsonSerializable(typeof(PairErrorResponse))]
internal sealed partial class ApiJson : JsonSerializerContext;
