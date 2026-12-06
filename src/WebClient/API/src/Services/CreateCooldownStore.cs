using System.Collections.Concurrent;

namespace Webmera.Api;

internal readonly record struct CooldownDecision(bool Allowed, long RetryAfterMs, int Violations);

/// <summary>
/// Per-IP exponential cooldown for session creation.
/// Normal creation sets a 5s base cooldown. Each request arriving before the cooldown expires
/// doubles the penalty (10s -> 20s -> 40s -> 80s -> ..., capped at 1 hour).
/// Waiting out the cooldown resets the violation counter back to 0 on the next successful call.
/// </summary>
internal sealed class CreateCooldownStore
{
    public const long BaseCooldownMs = 5_000;
    public const long MaxPenaltyMs = 3_600_000; // 1 hour cap
    private const long StaleRetentionMs = 600_000; // prune entries idle >10m past expiry

    private sealed class Entry
    {
        public object Gate { get; } = new();
        public long NextAllowedAtMs { get; set; }
        public int Violations { get; set; }
        public bool Removed { get; set; }
    }

    private readonly ConcurrentDictionary<string, Entry> _entries = new(StringComparer.Ordinal);

    public CooldownDecision CheckAndRecord(string clientKey)
    {
        long now = Environment.TickCount64;
        while (true)
        {
            var entry = _entries.GetOrAdd(clientKey, static _ => new Entry());

            lock (entry.Gate)
            {
                if (entry.Removed) continue;

                if (now < entry.NextAllowedAtMs)
                {
                    entry.Violations = Math.Min(entry.Violations + 1, 20);
                    long penaltyMs = ComputePenaltyMs(entry.Violations);
                    entry.NextAllowedAtMs = now + penaltyMs;
                    return new CooldownDecision(false, penaltyMs, entry.Violations);
                }

                entry.Violations = 0;
                entry.NextAllowedAtMs = now + BaseCooldownMs;
                return new CooldownDecision(true, BaseCooldownMs, 0);
            }
        }
    }

    public void UndoFreshBaseCooldown(string clientKey)
    {
        if (!_entries.TryGetValue(clientKey, out var entry)) return;
        lock (entry.Gate)
        {
            if (!entry.Removed && entry.Violations == 0)
                entry.NextAllowedAtMs = 0;
        }
    }

    public void RemoveStale()
    {
        long cutoff = Environment.TickCount64 - StaleRetentionMs;
        foreach (var (key, entry) in _entries)
        {
            lock (entry.Gate)
            {
                if (entry.Removed || entry.NextAllowedAtMs >= cutoff) continue;
                entry.Removed = true;
            }
            _entries.TryRemove(new KeyValuePair<string, Entry>(key, entry));
        }
    }

    private static long ComputePenaltyMs(int violations)
    {
        // violations=1 -> 10s, 2 -> 20s, 3 -> 40s, 4 -> 80s, ...
        long scaled = BaseCooldownMs << Math.Min(violations, 12);
        return Math.Min(scaled, MaxPenaltyMs);
    }
}
