using System;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace NetCafeClient;

internal sealed class KioskPolicy
{
    internal const string PublicKey = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEz8TX7zib8PMOIQCCp6NWgTTm1WYy6qCFRwohpw0GJmh1nkviGRlsPQwI9MGqnVRJWcmJxwMhHs0O7bfb6kO2Iw==";
    internal static readonly object ConfigLock = new();
    private readonly ECDiffieHellman _channel = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
    internal string ChannelKey => Convert.ToBase64String(_channel.ExportSubjectPublicKeyInfo());

    internal static void WriteAtomic(string path, JsonObject config, string? backup = null)
    {
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(file, config, new JsonSerializerOptions { WriteIndented = true });
                file.Flush(true);
            }
            if (backup == null) File.Move(temp, path, true);
            else File.Replace(temp, path, backup);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    internal object? Receive(JsonElement packet, string path, Action changed)
    {
        string proof = "";
        long revision = 0;
        try
        {
            using var peer = ECDiffieHellman.Create();
            peer.ImportSubjectPublicKeyInfo(packet.GetProperty("peer").GetBytesFromBase64(), out _);
            using var aes = new AesGcm(_channel.DeriveKeyFromHash(peer.PublicKey, HashAlgorithmName.SHA256), 16);
            var cipher = packet.GetProperty("data").GetBytesFromBase64();
            if (cipher.Length > 4096) return null;
            var clear = new byte[cipher.Length];
            aes.Decrypt(packet.GetProperty("iv").GetBytesFromBase64(), cipher, packet.GetProperty("tag").GetBytesFromBase64(), clear);
            using var message = JsonDocument.Parse(clear);
            proof = message.RootElement.GetProperty("proof").GetString() ?? "";
            var envelope = message.RootElement.GetProperty("envelope");
            var body = envelope.GetProperty("body").GetBytesFromBase64();
            using var key = ECDsa.Create();
            key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(PublicKey), out _);
            if (!key.VerifyData(body, envelope.GetProperty("signature").GetBytesFromBase64(), HashAlgorithmName.SHA256,
                DSASignatureFormat.IeeeP1363FixedFieldConcatenation)) return null;
            using var policy = JsonDocument.Parse(body);
            var p = policy.RootElement;
            revision = p.GetProperty("revision").GetInt64();
            var club = p.GetProperty("clubId").GetInt64();
            var hwid = p.GetProperty("hardwareFingerprint").GetString();
            if (club < 1 || revision < 1 || string.IsNullOrWhiteSpace(hwid) || p.GetProperty("kind").GetString() != "KIOSK_EXIT_V1" ||
                p.GetProperty("salt").GetBytesFromBase64().Length != 32 || p.GetProperty("hash").GetBytesFromBase64().Length != 32) return null;
            var verifier = new JsonObject
            {
                ["algorithm"] = "pbkdf2-sha256", ["iterations"] = 600000,
                ["salt"] = p.GetProperty("salt").GetString(), ["hash"] = p.GetProperty("hash").GetString()
            };
            bool replaced;
            lock (ConfigLock)
            {
                var config = JsonNode.Parse(File.ReadAllText(path))!.AsObject();
                var previous = config["kioskPolicy"];
                var prior = previous?["revision"]?.GetValue<long>() ?? 0;
                if (previous != null && (previous["clubId"]!.GetValue<long>() != club ||
                    previous["hwid"]!.GetValue<string>() != hwid || revision < prior))
                    return new { proof, revision, saved = false };
                replaced = prior != revision || !JsonNode.DeepEquals(config["emergencyAccess"], verifier);
                if (replaced)
                {
                    config["emergencyAccess"] = verifier;
                    config["kioskPolicy"] = new JsonObject { ["clubId"] = club, ["hwid"] = hwid, ["revision"] = revision };
                    WriteAtomic(path, config);
                }
                // Confirm the same file used by the locked-screen administrator dialog.
                var stored = JsonNode.Parse(File.ReadAllText(path))!;
                if (!JsonNode.DeepEquals(stored["emergencyAccess"], verifier) || stored["kioskPolicy"]!["revision"]!.GetValue<long>() != revision)
                    return new { proof, revision, saved = false };
            }
            if (replaced) changed();
            return new { proof, revision, saved = true };
        }
        catch { return revision > 0 ? new { proof, revision, saved = false } : null; }
    }
}
