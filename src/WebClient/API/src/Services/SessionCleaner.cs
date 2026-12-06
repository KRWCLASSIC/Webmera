namespace Webmera.Api;

internal sealed class SessionCleaner(SessionStore store, CreateCooldownStore cooldowns) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            store.RemoveExpired();
            cooldowns.RemoveStale();
        }
    }
}
