using System.Buffers.Text;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Webmera.App;

/// <summary>
/// DPAPI-encrypted persistent device pairing store at %LocalAppData%\Webmera\pairings.dat.
/// Bound to the current Windows user account via CryptProtectData (no plaintext JSON, zero dependencies).
/// Stores only one-way SHA-256 hashes of per-phone pairing secrets (raw secrets are never written on PC).
/// </summary>
internal sealed unsafe class PairingStore
{
    private const int MaxDevices = 32;
    private const uint CRYPTPROTECT_UI_FORBIDDEN = 0x1;

    private static ReadOnlySpan<byte> FileMagic => "WMPR\x01"u8;
    private static ReadOnlySpan<byte> Entropy => "Webmera.Pairings.v1"u8;

    private static readonly string VaultDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Webmera");

    private static readonly string VaultPath = Path.Combine(VaultDir, "pairings.dat");

    [StructLayout(LayoutKind.Sequential)]
    private struct DATA_BLOB
    {
        public uint cbData;
        public nint pbData;
    }

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptProtectData(
        ref DATA_BLOB pDataIn,
        string? szDataDescr,
        ref DATA_BLOB pOptionalEntropy,
        nint pvReserved,
        nint pPromptStruct,
        uint dwFlags,
        out DATA_BLOB pDataOut);

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptUnprotectData(
        ref DATA_BLOB pDataIn,
        nint ppszDataDescr,
        ref DATA_BLOB pOptionalEntropy,
        nint pvReserved,
        nint pPromptStruct,
        uint dwFlags,
        out DATA_BLOB pDataOut);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern nint LocalFree(nint hMem);

    private readonly object _lock = new();
    private PairingVaultData _vault;
    private bool _hasPersistedVault;
    private bool _quarantineExistingOnSave;

    public event Action? Changed;

    public string DefaultPcName { get; } = string.IsNullOrWhiteSpace(Environment.MachineName)
        ? "Windows PC"
        : Environment.MachineName;

    public string PcName
    {
        get
        {
            lock (_lock)
                return string.IsNullOrWhiteSpace(_vault.CustomPcName) ? DefaultPcName : _vault.CustomPcName;
        }
    }

    public PairingStore()
    {
        _vault = LoadOrCreateVault(out _hasPersistedVault, out _quarantineExistingOnSave);
    }

    public bool ShouldStayConnected
    {
        get
        {
            lock (_lock)
                return _hasPersistedVault || _vault.Devices.Count > 0;
        }
    }

    public string HostId
    {
        get { lock (_lock) return _vault.HostId; }
    }

    public string HostAuthHash
    {
        get { lock (_lock) return ComputeSha256Hex(_vault.HostAuthSecret); }
    }

    public string? LastServerUrl
    {
        get { lock (_lock) return _vault.LastServerUrl; }
    }

    public bool HasPair(string? pairId)
    {
        if (string.IsNullOrWhiteSpace(pairId)) return false;
        lock (_lock)
            return _vault.Devices.Any(d => string.Equals(d.PairId, pairId, StringComparison.Ordinal));
    }

    public List<PairedDeviceDto> GetUiDevices()
    {
        lock (_lock)
        {
            return _vault.Devices
                .OrderByDescending(d => d.LastSeenUtc, StringComparer.Ordinal)
                .Select(d => new PairedDeviceDto
                {
                    Id = d.PairId,
                    Name = string.IsNullOrWhiteSpace(d.DeviceName) ? "Phone" : d.DeviceName,
                    PairedAt = d.PairedAtUtc,
                    LastSeen = d.LastSeenUtc,
                })
                .ToList();
        }
    }

    public List<PairWsRegisterItem> GetRegistrationItems()
    {
        lock (_lock)
        {
            return _vault.Devices
                .Select(d => new PairWsRegisterItem(d.PairId, d.SecretHash))
                .ToList();
        }
    }

    public void SetLastServerUrl(string serverUrl)
    {
        if (string.IsNullOrWhiteSpace(serverUrl)) return;
        lock (_lock)
        {
            if (string.Equals(_vault.LastServerUrl, serverUrl, StringComparison.OrdinalIgnoreCase))
                return;
            string? prevUrl = _vault.LastServerUrl;
            _vault.LastServerUrl = serverUrl;
            if (_hasPersistedVault && !SaveLocked())
                _vault.LastServerUrl = prevUrl;
        }
    }

    /// <summary>
    /// If <paramref name="existingPairId"/> already matches a paired device in the vault, updates its
    /// device name &amp; last-seen timestamp and returns <c>RawSecret = null</c>.
    /// Otherwise creates a brand-new 256-bit pairId + pairSecret, persists only its SHA-256 hash inside
    /// DPAPI-encrypted pairings.dat, and returns the one-time raw secret to send over the DTLS DataChannel.
    /// Rolls back in-memory mutations if writing to disk fails (<c>Persisted = false</c>).
    /// </summary>
    public (string HostId, string PairId, string? RawSecret, bool IsNew, bool Persisted) EnsurePairedDevice(
        string? deviceName,
        string? existingPairId,
        string? serverUrl)
    {
        string cleanName = SanitizeDeviceName(deviceName);
        string nowIso = DateTime.UtcNow.ToString("O");
        bool isNew;
        bool persisted;
        string hostId;
        string pairId;
        string? rawSecret = null;

        lock (_lock)
        {
            string? prevServerUrl = _vault.LastServerUrl;
            if (!string.IsNullOrWhiteSpace(serverUrl))
                _vault.LastServerUrl = serverUrl;

            var existing = !string.IsNullOrWhiteSpace(existingPairId)
                ? _vault.Devices.FirstOrDefault(d => string.Equals(d.PairId, existingPairId, StringComparison.Ordinal))
                : null;

            if (existing is not null)
            {
                string prevName = existing.DeviceName;
                string prevLastSeen = existing.LastSeenUtc;

                if (!existing.IsCustomName)
                    existing.DeviceName = cleanName;
                existing.LastSeenUtc = nowIso;
                hostId = _vault.HostId;
                pairId = existing.PairId;
                isNew = false;

                persisted = SaveLocked();
                if (!persisted)
                {
                    existing.DeviceName = prevName;
                    existing.LastSeenUtc = prevLastSeen;
                    _vault.LastServerUrl = prevServerUrl;
                }
            }
            else
            {
                var prevDevices = new List<PairingRecord>(_vault.Devices);
                while (_vault.Devices.Count >= MaxDevices)
                {
                    var oldest = _vault.Devices
                        .OrderBy(d => d.LastSeenUtc, StringComparer.Ordinal)
                        .First();
                    _vault.Devices.Remove(oldest);
                }

                string uniqueName = DeduplicateNameLocked(cleanName);
                pairId = NewToken32();
                rawSecret = NewToken32();
                _vault.Devices.Add(new PairingRecord
                {
                    PairId = pairId,
                    SecretHash = ComputeSha256Hex(rawSecret),
                    DeviceName = uniqueName,
                    IsCustomName = false,
                    PairedAtUtc = nowIso,
                    LastSeenUtc = nowIso,
                });
                hostId = _vault.HostId;
                isNew = true;

                persisted = SaveLocked();
                if (!persisted)
                {
                    _vault.Devices = prevDevices;
                    _vault.LastServerUrl = prevServerUrl;
                    rawSecret = null;
                }
            }
        }

        if (persisted)
            Changed?.Invoke();
        return (hostId, pairId, rawSecret, isNew, persisted);
    }

    public bool TouchLastSeen(string pairId, string? deviceName = null)
    {
        if (string.IsNullOrWhiteSpace(pairId)) return false;
        bool updated = false;
        lock (_lock)
        {
            var dev = _vault.Devices.FirstOrDefault(d => string.Equals(d.PairId, pairId, StringComparison.Ordinal));
            if (dev is null) return false;
            string prevLastSeen = dev.LastSeenUtc;
            string prevName = dev.DeviceName;
            dev.LastSeenUtc = DateTime.UtcNow.ToString("O");
            if (!dev.IsCustomName && !string.IsNullOrWhiteSpace(deviceName))
                dev.DeviceName = SanitizeDeviceName(deviceName);
            if (!SaveLocked())
            {
                dev.LastSeenUtc = prevLastSeen;
                dev.DeviceName = prevName;
                return false;
            }
            updated = true;
        }
        if (updated) Changed?.Invoke();
        return updated;
    }

    public bool RenamePc(string? name)
    {
        string? cleaned = TrySanitizeName(name);
        string? nextCustom = cleaned is null || string.Equals(cleaned, DefaultPcName, StringComparison.Ordinal)
            ? null
            : cleaned;

        lock (_lock)
        {
            if (string.Equals(_vault.CustomPcName, nextCustom, StringComparison.Ordinal))
                return false;
            string? prevCustom = _vault.CustomPcName;
            _vault.CustomPcName = nextCustom;
            if (!SaveLocked())
            {
                _vault.CustomPcName = prevCustom;
                return false;
            }
        }
        AppLog.Info($"[Pairing] PC display name updated to '{PcName}'.");
        Changed?.Invoke();
        return true;
    }

    public bool RenameDevice(string pairId, string? name)
    {
        if (string.IsNullOrWhiteSpace(pairId)) return false;
        string? cleaned = TrySanitizeName(name);
        if (cleaned is null) return false;

        lock (_lock)
        {
            var dev = _vault.Devices.FirstOrDefault(d => string.Equals(d.PairId, pairId, StringComparison.Ordinal));
            if (dev is null) return false;
            if (string.Equals(dev.DeviceName, cleaned, StringComparison.Ordinal) && dev.IsCustomName)
                return false;
            string prevName = dev.DeviceName;
            bool prevIsCustom = dev.IsCustomName;
            dev.DeviceName = cleaned;
            dev.IsCustomName = true;
            if (!SaveLocked())
            {
                dev.DeviceName = prevName;
                dev.IsCustomName = prevIsCustom;
                return false;
            }
        }
        AppLog.Info($"[Pairing] Renamed paired device {pairId[..Math.Min(8, pairId.Length)]}... to '{cleaned}'.");
        Changed?.Invoke();
        return true;
    }

    private string DeduplicateNameLocked(string baseName)
    {
        if (!_vault.Devices.Any(d => string.Equals(d.DeviceName, baseName, StringComparison.OrdinalIgnoreCase)))
            return baseName;

        for (int n = 2; n <= MaxDevices + 2; n++)
        {
            string suffix = $" ({n})";
            string prefix = baseName.Length + suffix.Length > 48
                ? baseName[..(48 - suffix.Length)].TrimEnd()
                : baseName;
            string candidate = prefix + suffix;
            if (!_vault.Devices.Any(d => string.Equals(d.DeviceName, candidate, StringComparison.OrdinalIgnoreCase)))
                return candidate;
        }
        return baseName;
    }

    public bool Forget(string pairId)
    {
        if (string.IsNullOrWhiteSpace(pairId)) return false;
        lock (_lock)
        {
            if (!_vault.Devices.Any(d => string.Equals(d.PairId, pairId, StringComparison.Ordinal)))
                return false;
            var prevDevices = new List<PairingRecord>(_vault.Devices);
            _vault.Devices.RemoveAll(d => string.Equals(d.PairId, pairId, StringComparison.Ordinal));
            if (!SaveLocked())
            {
                _vault.Devices = prevDevices;
                return false;
            }
        }
        AppLog.Info($"[Pairing] Forgot paired device {pairId[..Math.Min(8, pairId.Length)]}...");
        Changed?.Invoke();
        return true;
    }

    public bool ForgetAll()
    {
        lock (_lock)
        {
            if (_vault.Devices.Count == 0) return false;
            var prevDevices = new List<PairingRecord>(_vault.Devices);
            _vault.Devices.Clear();
            // Keep HostId + HostAuthSecret so any previously paired phone checking online status
            // receives "revoked" instead of "offline" and clears its stale saved entry cleanly.
            if (!SaveLocked())
            {
                _vault.Devices = prevDevices;
                return false;
            }
        }
        AppLog.Info("[Pairing] Forgot all paired devices.");
        Changed?.Invoke();
        return true;
    }

    private static string? TrySanitizeName(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        string trimmed = raw.Trim();
        var sb = new StringBuilder(Math.Min(trimmed.Length, 48));
        foreach (char c in trimmed)
        {
            if (sb.Length >= 48) break;
            if (!char.IsControl(c)) sb.Append(c);
        }
        string clean = sb.ToString().Trim();
        return clean.Length > 0 ? clean : null;
    }

    private static string SanitizeDeviceName(string? raw) => TrySanitizeName(raw) ?? "Phone";

    private static string NewToken32() => Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));

    private static string ComputeSha256Hex(string input)
    {
        byte[] hash = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static PairingVaultData CreateFreshVault() => new()
    {
        HostId = NewToken32(),
        HostAuthSecret = NewToken32(),
        Devices = [],
    };

    private static PairingVaultData LoadOrCreateVault(out bool loadedFromDisk, out bool quarantineExistingOnSave)
    {
        loadedFromDisk = false;
        quarantineExistingOnSave = false;
        try
        {
            if (!File.Exists(VaultPath))
                return CreateFreshVault();

            byte[] fileBytes = File.ReadAllBytes(VaultPath);
            if (fileBytes.Length <= FileMagic.Length || !fileBytes.AsSpan(0, FileMagic.Length).SequenceEqual(FileMagic))
            {
                AppLog.Warn("[Pairing] pairings.dat has invalid magic header; existing file will be backed up before overwriting.");
                quarantineExistingOnSave = true;
                return CreateFreshVault();
            }

            byte[]? plain = UnprotectDpapi(fileBytes.AsSpan(FileMagic.Length));
            if (plain is null)
            {
                AppLog.Warn("[Pairing] Could not decrypt pairings.dat via DPAPI (different Windows user/PC or corrupted file); existing file will be backed up before overwriting.");
                quarantineExistingOnSave = true;
                return CreateFreshVault();
            }

            PairingVaultData? data;
            try
            {
                data = JsonSerializer.Deserialize(plain, AppJsonContext.Default.PairingVaultData);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(plain);
            }

            if (data is null || string.IsNullOrWhiteSpace(data.HostId) || string.IsNullOrWhiteSpace(data.HostAuthSecret))
            {
                AppLog.Warn("[Pairing] pairings.dat payload incomplete; existing file will be backed up before overwriting.");
                quarantineExistingOnSave = true;
                return CreateFreshVault();
            }

            data.Devices ??= [];
            loadedFromDisk = true;
            AppLog.Info($"[Pairing] Loaded DPAPI pairings.dat ({data.Devices.Count} paired device{(data.Devices.Count == 1 ? "" : "s")}).");
            return data;
        }
        catch (Exception ex)
        {
            AppLog.Warn($"[Pairing] Failed to load pairings.dat ({ex.Message}); existing file will be backed up before overwriting.");
            quarantineExistingOnSave = File.Exists(VaultPath);
            return CreateFreshVault();
        }
    }

    private bool SaveLocked()
    {
        string tmp = $"{VaultPath}.{Environment.ProcessId}.tmp";
        try
        {
            Directory.CreateDirectory(VaultDir);
            byte[] plain = JsonSerializer.SerializeToUtf8Bytes(_vault, AppJsonContext.Default.PairingVaultData);
            byte[]? cipher;
            try
            {
                cipher = ProtectDpapi(plain);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(plain);
            }

            if (cipher is null)
            {
                AppLog.Error($"[Pairing] DPAPI CryptProtectData failed (Win32={Marshal.GetLastWin32Error()}).");
                return false;
            }

            byte[] output = new byte[FileMagic.Length + cipher.Length];
            FileMagic.CopyTo(output);
            Buffer.BlockCopy(cipher, 0, output, FileMagic.Length, cipher.Length);

            File.WriteAllBytes(tmp, output);

            if (_quarantineExistingOnSave && File.Exists(VaultPath))
            {
                string backup = $"{VaultPath}.bak.{DateTime.UtcNow:yyyyMMddHHmmssfff}";
                File.Move(VaultPath, backup, overwrite: false);
                _quarantineExistingOnSave = false;
                AppLog.Warn($"[Pairing] Backed up unreadable vault to '{backup}'.");
            }

            File.Move(tmp, VaultPath, overwrite: true);
            _hasPersistedVault = true;
            return true;
        }
        catch (Exception ex)
        {
            AppLog.Error("[Pairing] Failed to save DPAPI pairings.dat", ex);
            try
            {
                if (File.Exists(tmp)) File.Delete(tmp);
            }
            catch
            {
                // Best-effort temp cleanup
            }
            return false;
        }
    }

    private static byte[]? ProtectDpapi(ReadOnlySpan<byte> plain)
    {
        fixed (byte* pIn = plain)
        fixed (byte* pEnt = Entropy)
        {
            var inBlob = new DATA_BLOB { cbData = (uint)plain.Length, pbData = (nint)pIn };
            var entBlob = new DATA_BLOB { cbData = (uint)Entropy.Length, pbData = (nint)pEnt };

            if (!CryptProtectData(ref inBlob, null, ref entBlob, 0, 0, CRYPTPROTECT_UI_FORBIDDEN, out DATA_BLOB outBlob))
                return null;

            try
            {
                if (outBlob.pbData == 0 || outBlob.cbData == 0) return null;
                byte[] result = new byte[outBlob.cbData];
                Marshal.Copy(outBlob.pbData, result, 0, (int)outBlob.cbData);
                return result;
            }
            finally
            {
                if (outBlob.pbData != 0) LocalFree(outBlob.pbData);
            }
        }
    }

    private static byte[]? UnprotectDpapi(ReadOnlySpan<byte> cipher)
    {
        fixed (byte* pIn = cipher)
        fixed (byte* pEnt = Entropy)
        {
            var inBlob = new DATA_BLOB { cbData = (uint)cipher.Length, pbData = (nint)pIn };
            var entBlob = new DATA_BLOB { cbData = (uint)Entropy.Length, pbData = (nint)pEnt };

            if (!CryptUnprotectData(ref inBlob, 0, ref entBlob, 0, 0, CRYPTPROTECT_UI_FORBIDDEN, out DATA_BLOB outBlob))
                return null;

            try
            {
                if (outBlob.pbData == 0 || outBlob.cbData == 0) return null;
                byte[] result = new byte[outBlob.cbData];
                Marshal.Copy(outBlob.pbData, result, 0, (int)outBlob.cbData);
                return result;
            }
            finally
            {
                if (outBlob.pbData != 0) LocalFree(outBlob.pbData);
            }
        }
    }
}
