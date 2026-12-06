namespace Webmera.Api;

internal static class SessionEndpoints
{
    private const int MaxSdpChars = 15_000;

    internal static string GetClientKey(HttpContext ctx) => ctx.Connection.RemoteIpAddress?.ToString() ?? "no-ip";

    private static bool IsSdp(string? s) => s is { Length: > 0 and <= MaxSdpChars } && s.StartsWith("v=0", StringComparison.Ordinal);

    public static IEndpointRouteBuilder MapSessionEndpoints(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/session");

        // Host: create a session from its offer (5s base cooldown, doubling on early retries: 10s, 20s, 40s, 80s...).
        api.MapPost("", IResult (HttpContext ctx, CreateSessionRequest req, SessionStore store, CreateCooldownStore cooldowns) =>
        {
            if (!IsSdp(req.Offer)) return Results.BadRequest();

            string clientKey = GetClientKey(ctx);
            var decision = cooldowns.CheckAndRecord(clientKey);
            if (!decision.Allowed)
            {
                long retrySeconds = Math.Max(1, (long)Math.Ceiling(decision.RetryAfterMs / 1000.0));
                ctx.Response.Headers.RetryAfter = retrySeconds.ToString();
                return Results.Json(
                    new CooldownErrorResponse(decision.RetryAfterMs, decision.Violations),
                    ApiJson.Default.CooldownErrorResponse,
                    statusCode: StatusCodes.Status429TooManyRequests);
            }

            var session = store.TryCreate(req.Offer!, clientKey);
            if (session is null)
            {
                cooldowns.UndoFreshBaseCooldown(clientKey);
                return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
            }

            return Results.Json(
                new CreateSessionResponse(session.Sid, session.HostToken, decision.RetryAfterMs),
                ApiJson.Default.CreateSessionResponse);
        });

        // Phone: fetch the offer (until it has been answered).
        api.MapGet("/{sid}/offer", IResult (HttpContext ctx, string sid, SessionStore store) =>
        {
            var session = store.Get(sid);
            string? offer = session is null ? null : store.GetOffer(session);
            if (offer is null || session is null) return Results.NotFound();

            bool networkMismatch = SessionStore.AreLikelyDifferentNetworks(session.HostIp, GetClientKey(ctx));
            return Results.Json(new OfferResponse(offer, networkMismatch), ApiJson.Default.OfferResponse);
        }).RequireRateLimiting("poll");

        // Phone: write the answer, exactly once.
        api.MapPost("/{sid}/answer", IResult (string sid, AnswerRequest req, SessionStore store) =>
        {
            if (!IsSdp(req.Answer)) return Results.BadRequest();

            var session = store.Get(sid);
            if (session is null) return Results.NotFound();

            return store.WriteAnswer(session, req.Answer!) == AnswerWriteResult.Stored
                ? Results.NoContent()
                : Results.Conflict();
        }).RequireRateLimiting("poll");

        // Host: collect the answer (deletes the session).
        api.MapGet("/{sid}/answer", IResult (string sid, HttpRequest request, SessionStore store) =>
        {
            var session = store.Get(sid);
            if (session is null) return Results.NotFound();

            if (!SessionStore.TokenEquals(session.HostToken, request.Headers["X-Host-Token"].ToString()))
                return Results.Unauthorized();

            string? answer = store.TakeAnswer(session);
            return answer is null
                ? Results.NoContent()
                : Results.Json(new AnswerResponse(answer), ApiJson.Default.AnswerResponse);
        }).RequireRateLimiting("poll");

        return app;
    }
}
