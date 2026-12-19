using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;
using Webmera.Api;

const int MaxBodyBytes = 16 * 1024;

// Handle self-update & version CLI commands before loading webmera.json so `--update` works cleanly in
// PufferPanel Install hooks or fresh folders. All server runtime settings still live exclusively in webmera.json.
if (await SelfUpdater.TryHandleCliAsync(args) is int cliExitCode)
{
    return cliExitCode;
}

SelfUpdater.CleanupStaleArtifacts();

WebmeraConfig config;
try
{
    config = WebmeraConfig.Load();
}
catch (WebmeraConfigException ex)
{
    Console.Error.WriteLine($"Webmera API: {ex.Message}");
    return 1;
}

var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { ContentRootPath = AppContext.BaseDirectory });
builder.WebHost.UseUrls(config.ListenUrl);
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);

builder.WebHost.ConfigureKestrel(o =>
{
    o.AddServerHeader = false;
    o.Limits.MaxRequestBodySize = MaxBodyBytes;
});

// Stateless in-memory signaling server — never hang 30s waiting on lingering proxy/keep-alive drains.
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(3));

builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.TypeInfoResolverChain.Insert(0, ApiJson.Default));
builder.Services.AddSingleton<SessionStore>();
builder.Services.AddSingleton<CreateCooldownStore>();
builder.Services.AddSingleton<PairingHub>();
builder.Services.AddHostedService<SessionCleaner>();

// Behind a reverse proxy / tunnel the client IP only arrives in X-Forwarded-For. The framework defaults trust a proxy
// on this machine (127.0.0.0/8 and ::1) and nothing else, which is the nginx-on-the-same-box setup, so the headers
// are always honoured for it and never for a direct client (who could otherwise spoof an IP and dodge the rate
// limits). Proxies on other machines are listed in webmera.json "trustedProxies".
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    foreach (var address in config.TrustedProxyAddresses) o.KnownProxies.Add(address);
    foreach (var network in config.TrustedProxyNetworks) o.KnownIPNetworks.Add(network);
});

builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    // Offer fetch / answer post / answer polling (the host polls every 500 ms = 120 per minute).
    o.AddPolicy("poll", ctx => RateLimitPartition.GetSlidingWindowLimiter(SessionEndpoints.GetClientKey(ctx), _ => new SlidingWindowRateLimiterOptions
    {
        PermitLimit = 300,
        Window = TimeSpan.FromMinutes(1),
        SegmentsPerWindow = 6,
        QueueLimit = 0,
    }));

    // Persistent pairing status checks & knocks.
    o.AddPolicy("pair", ctx => RateLimitPartition.GetSlidingWindowLimiter(SessionEndpoints.GetClientKey(ctx), _ => new SlidingWindowRateLimiterOptions
    {
        PermitLimit = 60,
        Window = TimeSpan.FromMinutes(1),
        SegmentsPerWindow = 6,
        QueueLimit = 0,
    }));
});

var app = builder.Build();

app.UseForwardedHeaders();
app.UseWebSockets(new WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(25),
    KeepAliveTimeout = TimeSpan.FromSeconds(15),
});
app.UseRateLimiter();

// Polled GETs must never be served from a browser/proxy cache (iOS Safari is eager with that).
app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path.StartsWithSegments("/api"))
        ctx.Response.Headers.CacheControl = "no-store";
    await next();
});

app.UseDefaultFiles();
app.UseStaticFiles();

app.MapSessionEndpoints();
app.MapPairingEndpoints();

app.Logger.LogInformation(
    "Webmera API settings: {Source} | listen {Listen} | trusted proxies: {Proxies}",
    config.SourcePath ?? $"none ({WebmeraConfig.FileName} not found, built-in defaults)",
    config.ListenUrl,
    config.TrustedProxyText);

app.Run();
return 0;
