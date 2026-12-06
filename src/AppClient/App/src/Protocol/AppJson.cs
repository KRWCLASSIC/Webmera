using System.Text.Json;
using System.Text.Json.Serialization;

namespace Webmera.App;

internal sealed record SignalingOfferReq(string Offer);
internal sealed record SignalingCreateRes(string? Sid, string? HostToken, long? CooldownMs);
internal sealed record SignalingCooldownRes(long? RetryAfterMs, int? Violations);
internal sealed record SignalingAnswerRes(string? Answer);

internal sealed class RingLightDto
{
    public bool Enabled { get; set; }
    public string Mode { get; set; } = "gradient";
    public int Size { get; set; } = 45;
    public int Brightness { get; set; } = 95;
}

internal sealed class CameraLensDto
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string? Facing { get; set; }
}

internal sealed class PhoneCapsDto
{
    public int? MaxLongSide { get; set; }
    public int? MaxShortSide { get; set; }
    public int? MaxFps { get; set; }
    public string Facing { get; set; } = "environment";
    public string? ActiveDeviceId { get; set; }
    public List<CameraLensDto> Lenses { get; set; } = [];
    public bool TorchSupported { get; set; }
    public bool TorchOn { get; set; }
    public RingLightDto RingLight { get; set; } = new();
}

internal sealed class StreamStatsDto
{
    public string IceGatheringState { get; set; } = "new";
    public string IceConnectionState { get; set; } = "new";
    public string ConnectionState { get; set; } = "new";
    public int Width { get; set; }
    public int Height { get; set; }
    public double? Fps { get; set; }
    public double? Kbps { get; set; }
    public string? Codec { get; set; }
    public double? JitterMs { get; set; }
    public double? LatencyMs { get; set; }
    public double? RttMs { get; set; }
    public double? BufferMs { get; set; }
    public int PacketsLost { get; set; }
}

internal sealed class LogEntryDto
{
    public int Id { get; set; }
    public string Time { get; set; } = "";
    public string Message { get; set; } = "";
    public string Level { get; set; } = "info";
}

internal sealed class SessionSnapshotDto
{
    public string Type { get; set; } = "sessionState";
    public string Phase { get; set; } = "creating";
    public string PhoneUrl { get; set; } = "";
    public int SecondsLeft { get; set; } = 60;
    public int ReconnectSecondsLeft { get; set; }
    public int CooldownSecondsLeft { get; set; }
    public bool IsRateLimited { get; set; }
    public string ErrorMessage { get; set; } = "";
    public string? DisconnectReason { get; set; }
    public string? ActivePairId { get; set; }
    public bool Paused { get; set; }
    public bool HasSyncedSettings { get; set; }
    public string ActiveQualityPreset { get; set; } = "auto";
    public bool ActiveLowLatency { get; set; } = true;
    public bool ActiveMirrored { get; set; }
    public int ActiveRotation { get; set; }
    public string ActiveFitMode { get; set; } = "contain";
    public PhoneCapsDto? PhoneCaps { get; set; }
    public StreamStatsDto Stats { get; set; } = new();
    public List<LogEntryDto> Logs { get; set; } = [];
}

internal sealed class RemoteSyncEventDto
{
    public string Type { get; set; } = "remoteSync";
    public string? QualityPreset { get; set; }
    public bool? LowLatency { get; set; }
    public bool? Mirrored { get; set; }
    public int? Rotation { get; set; }
    public string? FitMode { get; set; }
}

internal sealed class PairedDeviceDto
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string PairedAt { get; set; } = "";
    public string LastSeen { get; set; } = "";
}

internal sealed class PairingRecord
{
    public string PairId { get; set; } = "";
    public string SecretHash { get; set; } = "";
    public string DeviceName { get; set; } = "";
    public bool IsCustomName { get; set; }
    public string PairedAtUtc { get; set; } = "";
    public string LastSeenUtc { get; set; } = "";
}

internal sealed class PairingVaultData
{
    public string HostId { get; set; } = "";
    public string HostAuthSecret { get; set; } = "";
    public string? CustomPcName { get; set; }
    public string? LastServerUrl { get; set; }
    public List<PairingRecord> Devices { get; set; } = [];
}

internal sealed record PairWsRegisterItem(string PairId, string SecretHash);

internal sealed class PairWsOutbound
{
    public string Type { get; set; } = "";
    public string? HostId { get; set; }
    public string? HostAuthHash { get; set; }
    public bool? Busy { get; set; }
    public string? ActivePairId { get; set; }
    public List<PairWsRegisterItem>? Pairs { get; set; }
    public string? ReqId { get; set; }
    public string? Offer { get; set; }
}

internal sealed class PairWsInbound
{
    public string? Type { get; set; }
    public string? ReqId { get; set; }
    public string? PairId { get; set; }
    public string? Sid { get; set; }
    public string? HostToken { get; set; }
}

internal sealed class AppSettingsDto
{
    public string ServerUrl { get; set; } = "https://webmera.krwclassic.com";
    public string Theme { get; set; } = "dark";
    public string AccentColor { get; set; } = "";
    public string ThemeSurfaceHex { get; set; } = "";
    public string ThemePrimaryHex { get; set; } = "";
    public string Language { get; set; } = "en";
    public bool LangHintDismissed { get; set; }
    public bool OnboardingCompleted { get; set; }
    public string LastSeenVersion { get; set; } = "";
    public string WindowControlsSide { get; set; } = "right";
    public string WindowButtonStyle { get; set; } = "mac";
    public string WindowGlyphStyle { get; set; } = "windows";
    public double UiScale { get; set; } = 1.0;
    public bool Mirrored { get; set; }
    public int Rotation { get; set; }
    public string FitMode { get; set; } = "contain";
    public string QualityPreset { get; set; } = "auto";
    public bool LowLatency { get; set; } = true;
    public string PreferredFacing { get; set; } = "environment";
    public bool StartInTray { get; set; } = true;
    public bool CloseToTray { get; set; } = true;
    public string UpdateSchedule { get; set; } = "daily";
    public bool AutoInstallUpdates { get; set; }
    public string LastUpdateCheckUtc { get; set; } = "";
}

internal sealed class UpdateStateDto
{
    public string CurrentVersion { get; set; } = "";
    public string Schedule { get; set; } = "daily";
    public bool AutoInstall { get; set; }
    public string Status { get; set; } = "idle";
    public string AvailableVersion { get; set; } = "";
    public string ReleaseNotes { get; set; } = "";
    public string ReleaseUrl { get; set; } = "";
    public string PublishedAt { get; set; } = "";
    public string LastCheckedAt { get; set; } = "";
    public long DownloadSizeBytes { get; set; }
    public int DownloadProgress { get; set; }
    public string Error { get; set; } = "";
    public bool ShowBadge { get; set; }
    public bool IsPortable { get; set; }
}

internal sealed class GitHubAssetDto
{
    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("browser_download_url")]
    public string? BrowserDownloadUrl { get; set; }

    [JsonPropertyName("size")]
    public long Size { get; set; }
}

internal sealed class GitHubReleaseDto
{
    [JsonPropertyName("tag_name")]
    public string? TagName { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("body")]
    public string? Body { get; set; }

    [JsonPropertyName("html_url")]
    public string? HtmlUrl { get; set; }

    [JsonPropertyName("published_at")]
    public string? PublishedAt { get; set; }

    [JsonPropertyName("draft")]
    public bool Draft { get; set; }

    [JsonPropertyName("prerelease")]
    public bool Prerelease { get; set; }

    [JsonPropertyName("assets")]
    public List<GitHubAssetDto>? Assets { get; set; }
}

internal sealed class CrashReportDto
{
    public string OccurredAtUtc { get; set; } = "";
    public string AppVersion { get; set; } = "";
    public string OsVersion { get; set; } = "";
    public bool IsPortable { get; set; }
    public string Source { get; set; } = "";
    public string ExceptionType { get; set; } = "";
    public string Message { get; set; } = "";
    public string StackTrace { get; set; } = "";
    public string LogTail { get; set; } = "";
    public string IssueUrl { get; set; } = "";
    public string CrashLogPath { get; set; } = "";
}

internal sealed class ReleaseEntryDto
{
    public string Version { get; set; } = "";
    public string Title { get; set; } = "";
    public string Body { get; set; } = "";
    public string ReleaseUrl { get; set; } = "";
    public string PublishedAt { get; set; } = "";
}

internal sealed class ReleaseNotesEventDto
{
    public string Type { get; set; } = "releaseNotes";
    public string Mode { get; set; } = "changelog";
    public bool Simulated { get; set; }
    public bool Silent { get; set; }
    public string Version { get; set; } = "";
    public string Title { get; set; } = "";
    public string Body { get; set; } = "";
    public string ReleaseUrl { get; set; } = "";
    public string PublishedAt { get; set; } = "";
    public List<ReleaseEntryDto> Entries { get; set; } = [];
    public string Error { get; set; } = "";
}

internal sealed class HostStateDto
{
    public string Type { get; set; } = "hostState";
    public bool Maximized { get; set; }
    public bool Focused { get; set; }
    public bool AutoStart { get; set; }
    public bool StartInTray { get; set; }
    public bool CloseToTray { get; set; }
    public string VcamStatus { get; set; } = "unsupported";
    public bool VcamBusy { get; set; }
    public string VcamError { get; set; } = "";
    public bool VcamPromptDismissed { get; set; }
    public int PreviewPort { get; set; }
    public string PreviewToken { get; set; } = "";
    public string PcName { get; set; } = "";
    public string DefaultPcName { get; set; } = "";
    public List<PairedDeviceDto> PairedDevices { get; set; } = [];
    public UpdateStateDto Update { get; set; } = new();
    public CrashReportDto? PendingCrash { get; set; }
    public AppSettingsDto Settings { get; set; } = new();
}

internal sealed class ControlMsgDto
{
    public string? Type { get; set; }
    public long? T { get; set; }
    public string? Preset { get; set; }
    public bool? LowLatency { get; set; }
    public int? MaxLongSide { get; set; }
    public int? MaxShortSide { get; set; }
    public int? MaxFps { get; set; }
    public string? Facing { get; set; }
    public string? ActiveDeviceId { get; set; }
    public List<CameraLensDto>? Lenses { get; set; }
    public string? DeviceId { get; set; }
    public bool? TorchSupported { get; set; }
    public bool? TorchOn { get; set; }
    public RingLightDto? RingLight { get; set; }
    public bool? Mirrored { get; set; }
    public int? Rotation { get; set; }
    public string? FitMode { get; set; }
    public bool? Paused { get; set; }
    public bool? Enabled { get; set; }
    public double? LatencyMs { get; set; }
    public double? RttMs { get; set; }
    public double? BufferMs { get; set; }
    public int? MaxBitrate { get; set; }
    public string? DeviceName { get; set; }
    public string? HostId { get; set; }
    public string? PairId { get; set; }
    public string? PairSecret { get; set; }
    public string? PcName { get; set; }
}

internal sealed class UiCommandDto
{
    public string? Cmd { get; set; }
    public string? ServerUrl { get; set; }
    public string? Preset { get; set; }
    public bool? LowLatency { get; set; }
    public bool? Mirrored { get; set; }
    public int? Rotation { get; set; }
    public string? FitMode { get; set; }
    public string? Facing { get; set; }
    public string? DeviceId { get; set; }
    public bool? Paused { get; set; }
    public bool? Enabled { get; set; }
    public RingLightDto? RingLight { get; set; }
    public string? Kind { get; set; }
    public string? Theme { get; set; }
    public string? Lang { get; set; }
    public string? PngBase64 { get; set; }
    public string? PairId { get; set; }
    public string? Name { get; set; }
    public string? Schedule { get; set; }
    public bool? AutoInstall { get; set; }
    public string? Url { get; set; }
    public string? Reason { get; set; }
    public string? Version { get; set; }
    public string? Mode { get; set; }
    public bool? Silent { get; set; }
    public bool? Latest { get; set; }
    public bool? All { get; set; }
    public AppSettingsDto? Settings { get; set; }
}

[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    PropertyNameCaseInsensitive = true)]
[JsonSerializable(typeof(SignalingOfferReq))]
[JsonSerializable(typeof(SignalingCreateRes))]
[JsonSerializable(typeof(SignalingCooldownRes))]
[JsonSerializable(typeof(SignalingAnswerRes))]
[JsonSerializable(typeof(SessionSnapshotDto))]
[JsonSerializable(typeof(RemoteSyncEventDto))]
[JsonSerializable(typeof(HostStateDto))]
[JsonSerializable(typeof(AppSettingsDto))]
[JsonSerializable(typeof(UpdateStateDto))]
[JsonSerializable(typeof(CrashReportDto))]
[JsonSerializable(typeof(ReleaseEntryDto))]
[JsonSerializable(typeof(ReleaseNotesEventDto))]
[JsonSerializable(typeof(GitHubReleaseDto))]
[JsonSerializable(typeof(List<GitHubReleaseDto>))]
[JsonSerializable(typeof(GitHubAssetDto))]
[JsonSerializable(typeof(ControlMsgDto))]
[JsonSerializable(typeof(UiCommandDto))]
[JsonSerializable(typeof(PairingVaultData))]
[JsonSerializable(typeof(PairWsOutbound))]
[JsonSerializable(typeof(PairWsInbound))]
internal sealed partial class AppJsonContext : JsonSerializerContext
{
}

[JsonSourceGenerationOptions(
    WriteIndented = true,
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    PropertyNameCaseInsensitive = true)]
[JsonSerializable(typeof(AppSettingsDto))]
internal sealed partial class AppSettingsPrettyJsonContext : JsonSerializerContext
{
}
