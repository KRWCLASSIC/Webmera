namespace Webmera.Api;

internal static class PairingEndpoints
{
    public static IEndpointRouteBuilder MapPairingEndpoints(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/pair");

        // PC host: single persistent idle WebSocket carrying all DPAPI-stored paired phone hashes.
        api.MapGet("/host", async (HttpContext ctx, PairingHub hub, IHostApplicationLifetime lifetime) =>
        {
            if (!ctx.WebSockets.IsWebSocketRequest)
                return Results.BadRequest();

            string hostIp = SessionEndpoints.GetClientKey(ctx);
            var acquire = hub.TryAcquireSocketSlot(hostIp);
            if (acquire == HostSocketAcquireResult.IpLimitReached)
                return Results.StatusCode(StatusCodes.Status429TooManyRequests);
            if (acquire == HostSocketAcquireResult.ServerFull)
                return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);

            try
            {
                using var ws = await ctx.WebSockets.AcceptWebSocketAsync();
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, lifetime.ApplicationStopping);
                await hub.HandleHostWebSocketAsync(ws, hostIp, cts.Token);
                return Results.Empty;
            }
            finally
            {
                hub.ReleaseSocketSlot(hostIp);
            }
        }).RequireRateLimiting("pair");

        // Phone: check online / busy / offline / revoked status of saved PCs without waking them.
        api.MapPost("/status", IResult (PairStatusRequest req, PairingHub hub) =>
        {
            if (req.Items is null || req.Items.Count == 0)
                return Results.Json(new PairStatusResponse(new Dictionary<string, string>()), ApiJson.Default.PairStatusResponse);

            var statuses = hub.QueryStatuses(req.Items);
            return Results.Json(new PairStatusResponse(statuses), ApiJson.Default.PairStatusResponse);
        }).RequireRateLimiting("pair");

        // Phone: knock a paired PC to trigger a fresh LAN WebRTC Offer (zero QR code).
        api.MapPost("/{pairId}/connect", async (
            HttpContext ctx,
            string pairId,
            PairConnectRequest req,
            PairingHub hub,
            SessionStore sessionStore,
            IHostApplicationLifetime lifetime) =>
        {
            string secret = ctx.Request.Headers["X-Pair-Secret"].ToString();
            if (!PairingHub.IsValidToken(pairId) ||
                !PairingHub.IsValidToken(req.HostId) ||
                !PairingHub.IsValidToken(secret))
            {
                return Results.BadRequest();
            }

            string phoneIp = SessionEndpoints.GetClientKey(ctx);
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, lifetime.ApplicationStopping);
            var res = await hub.KnockAsync(req.HostId!, pairId, secret, phoneIp, sessionStore, cts.Token);

            return res.Outcome switch
            {
                PairKnockOutcome.Ok => Results.Json(
                    new PairConnectResponse(res.Sid!, res.Offer!, NetworkMismatch: false),
                    ApiJson.Default.PairConnectResponse),
                PairKnockOutcome.NetworkMismatch => Results.Json(
                    new PairConnectResponse("", "", NetworkMismatch: true),
                    ApiJson.Default.PairConnectResponse),
                PairKnockOutcome.Offline => Results.Json(
                    new PairErrorResponse("offline"),
                    ApiJson.Default.PairErrorResponse,
                    statusCode: StatusCodes.Status404NotFound),
                PairKnockOutcome.Revoked => Results.Json(
                    new PairErrorResponse("revoked"),
                    ApiJson.Default.PairErrorResponse,
                    statusCode: StatusCodes.Status403Forbidden),
                PairKnockOutcome.Busy => Results.Json(
                    new PairErrorResponse("busy"),
                    ApiJson.Default.PairErrorResponse,
                    statusCode: StatusCodes.Status409Conflict),
                PairKnockOutcome.Timeout => Results.Json(
                    new PairErrorResponse("timeout"),
                    ApiJson.Default.PairErrorResponse,
                    statusCode: StatusCodes.Status504GatewayTimeout),
                PairKnockOutcome.Cancelled => Results.StatusCode(
                    lifetime.ApplicationStopping.IsCancellationRequested
                        ? StatusCodes.Status503ServiceUnavailable
                        : 499),
                PairKnockOutcome.ServerFull => Results.StatusCode(StatusCodes.Status503ServiceUnavailable),
                _ => Results.StatusCode(StatusCodes.Status502BadGateway),
            };
        }).RequireRateLimiting("pair");

        return app;
    }
}
