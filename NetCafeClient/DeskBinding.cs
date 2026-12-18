using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace NetCafeClient;

// A grant can only restore the address of a known offline desk. It grants no UI privileges.
internal sealed record DeskBinding(int Pc, string Server, long Club, string Hwid)
{
    private const string Endpoint = "https://softech-game-club.vercel.app/api/kiosk/rebind";
    internal static string Device(string nonce, string ip, string mac) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(nonce + "|" + ip + "|" +
            mac.Replace(":", "").Replace("-", "").ToUpperInvariant()))).ToLowerInvariant();

    private static bool Private(IPAddress address)
    {
        if (address.AddressFamily != AddressFamily.InterNetwork) return false;
        var b = address.GetAddressBytes();
        return b[0] == 10 || b[0] == 192 && b[1] == 168 || b[0] == 172 && b[1] is >= 16 and <= 31;
    }

    internal static async Task<DeskBinding> Request(string code)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(code, @"\A[0-9]{16}\z"))
            throw new InvalidOperationException("Super Admin bergan 16 ta raqamni kiriting.");
        var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        var devices = new List<string>();
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up || nic.GetPhysicalAddress().GetAddressBytes().Length != 6) continue;
            foreach (var address in nic.GetIPProperties().UnicastAddresses)
                if (Private(address.Address)) devices.Add(Device(nonce, address.Address.ToString(), nic.GetPhysicalAddress().ToString()));
        }
        if (devices.Count is < 1 or > 32) throw new InvalidOperationException("Lokal tarmoqni tekshiring.");
        using var cloud = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
            { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 16384 };
        using var response = await cloud.PostAsJsonAsync(Endpoint, new { code, nonce, devices });
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException((int)response.StatusCode switch {
                403 => "Kod yaroqsiz, ishlatilgan yoki muddati tugagan.",
                409 => "PC, IP, MAC yoki kassa hisoboti mos emas. Super Admin orqali tekshiring.",
                429 => "Urinishlar ko‘p. 10 daqiqadan keyin qayta urinib ko‘ring.",
                _ => "Bulutda tasdiqlanmadi. Internetni tekshiring."
            });
        using var doc = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
        var binding = Verify(doc.RootElement, nonce, WebSocketClientService.GetLanIdentity);
        try
        {
            using var local = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
                { Timeout = TimeSpan.FromSeconds(6), MaxResponseContentBufferSize = 65536 };
            using var status = JsonDocument.Parse(await local.GetByteArrayAsync("http://" + binding.Server + ":5000/api/license/status"));
            binding.CheckServer(status.RootElement);
        }
        catch { throw new InvalidOperationException("Kassa tasdiqlanmadi. Kassa IP va tarmoqni tekshirib, yangi kod oling."); }
        return binding;
    }

    internal static DeskBinding Verify(JsonElement envelope, string nonce, Func<Uri,(string ip,string mac)> route)
    {
        byte[] body = envelope.GetProperty("body").GetBytesFromBase64();
        using var key = ECDsa.Create();
        key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(KioskPolicy.PublicKey), out _);
        if (!key.VerifyData(body, envelope.GetProperty("signature").GetBytesFromBase64(), HashAlgorithmName.SHA256,
                DSASignatureFormat.IeeeP1363FixedFieldConcatenation)) throw new InvalidDataException();
        using var json = JsonDocument.Parse(body);
        var p = json.RootElement;
        var host = p.GetProperty("server").GetString()!;
        var pc = p.GetProperty("pc").GetInt32();
        var club = p.GetProperty("clubId").GetInt64();
        var hwid = p.GetProperty("hwid").GetString();
        var ttl = p.GetProperty("expires").GetInt64() - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if (p.GetProperty("kind").GetString() != "KIOSK_REBIND_V1" || p.GetProperty("nonce").GetString() != nonce ||
            ttl is <= 0 or > 900000 || pc is < 1 or > 9999 || club <= 0 || string.IsNullOrWhiteSpace(hwid) ||
            !IPAddress.TryParse(host, out var address) || !Private(address) || address.ToString() != host)
            throw new InvalidDataException();
        var (ip, mac) = route(new Uri("ws://" + host + ":5000/ws"));
        if (ip == host || p.GetProperty("device").GetString() != Device(nonce, ip, mac))
            throw new InvalidOperationException("Bu ulanish kodi boshqa qurilma uchun.");
        return new DeskBinding(pc, host, club, hwid);
    }

    internal void CheckServer(JsonElement server)
    {
        if (!server.GetProperty("isOperational").GetBoolean() || server.GetProperty("clubId").ToString() != Club.ToString() ||
            server.GetProperty("hwid").GetString() != Hwid) throw new InvalidDataException();
    }

    internal void Save(string path)
    {
        lock (KioskPolicy.ConfigLock)
        {
            var text = File.ReadAllText(path);
            JsonObject config;
            try { config = JsonNode.Parse(text) as JsonObject ?? throw new JsonException(); }
            catch (JsonException)
            {
                // Keep unreadable bytes in the atomic backup. The replacement stays locked
                // until the verified cashier provides the signed password for this club.
                config = new JsonObject();
            }
            if (config["kioskPolicy"] is { } policy &&
                (policy["clubId"]!.GetValue<long>() != Club || policy["hwid"]!.GetValue<string>() != Hwid))
                throw new InvalidOperationException("Boshqa klubga biriktirilgan. O‘zgartirilmadi.");
            config["kioskPolicy"] ??= new JsonObject { ["clubId"] = Club, ["hwid"] = Hwid, ["revision"] = 0 };
            foreach (var name in config.Select(pair => pair.Key).ToArray())
                if (name.Equals("pcNumber", StringComparison.OrdinalIgnoreCase) ||
                    name.Equals("workstationName", StringComparison.OrdinalIgnoreCase) ||
                    name.Equals("serverUrl", StringComparison.OrdinalIgnoreCase) ||
                    name.Equals("heartbeatIntervalSeconds", StringComparison.OrdinalIgnoreCase)) config.Remove(name);
            config["pcNumber"] = $"PC-{Pc:D2}";
            config["workstationName"] = $"PC-{Pc:D2}";
            config["serverUrl"] = $"ws://{Server}:5000/ws";
            config["heartbeatIntervalSeconds"] = 5;
            if (File.ReadAllText(path) != text) throw new IOException();
            KioskPolicy.WriteAtomic(path, config, path + ".repair-" + Guid.NewGuid().ToString("N") + ".bak");
            if (!JsonNode.DeepEquals(config, JsonNode.Parse(File.ReadAllText(path)))) throw new IOException();
        }
    }
}
