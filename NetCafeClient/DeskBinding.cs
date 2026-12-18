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
    private long Deadline { get; init; }

    private void CheckDeadline()
    {
        if (Environment.TickCount64 >= Deadline)
            throw new InvalidOperationException("R04 • Kod muddati tugadi. Super Admin orqali yangi kod oling.");
    }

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
        long started = Environment.TickCount64;
        using var response = await cloud.PostAsJsonAsync(Endpoint, new { code, nonce, devices });
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException((int)response.StatusCode switch {
                403 => "Kod yaroqsiz, ishlatilgan yoki muddati tugagan.",
                409 => "PC, IP, MAC yoki kassa hisoboti mos emas. Super Admin orqali tekshiring.",
                429 => "Urinishlar ko‘p. 10 daqiqadan keyin qayta urinib ko‘ring.",
                _ => "Bulutda tasdiqlanmadi. Internetni tekshiring."
            });
        DeskBinding binding;
        try
        {
            using var doc = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
            binding = Verify(doc.RootElement, nonce, WebSocketClientService.GetLanIdentity, started);
        }
        catch (InvalidOperationException) { throw; }
        catch (CryptographicException)
        {
            throw new InvalidOperationException("R03 • Bulut imzosini tekshirib bo‘lmadi.");
        }
        catch (Exception e) when (e is JsonException or FormatException or KeyNotFoundException or InvalidDataException)
        {
            throw new InvalidOperationException("R02 • Bulut javobi tasdiqlanmadi. Super Admin orqali yangi kod oling.");
        }
        try
        {
            using var local = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
                { Timeout = TimeSpan.FromSeconds(6), MaxResponseContentBufferSize = 65536 };
            using var status = JsonDocument.Parse(await local.GetByteArrayAsync("http://" + binding.Server + ":5000/api/license/status"));
            binding.CheckServer(status.RootElement);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            throw new InvalidOperationException("R06 • Kassa javob bermadi. Kassa IP manzili va lokal tarmoqni tekshiring.");
        }
        catch { throw new InvalidOperationException("R07 • Kassa litsenziyasi yoki klub mos kelmadi. Kassani tekshiring."); }
        binding.CheckDeadline();
        return binding;
    }

    internal static DeskBinding Verify(JsonElement envelope, string nonce, Func<Uri,(string ip,string mac)> route, long started)
    {
        byte[] body = envelope.GetProperty("body").GetBytesFromBase64();
        using var key = ECDsa.Create();
        key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(KioskPolicy.PublicKey), out _);
        if (!key.VerifyData(body, envelope.GetProperty("signature").GetBytesFromBase64(), HashAlgorithmName.SHA256,
                DSASignatureFormat.IeeeP1363FixedFieldConcatenation)) throw new InvalidOperationException("R03 • Bulut imzosi tasdiqlanmadi.");
        using var json = JsonDocument.Parse(body);
        var p = json.RootElement;
        var host = p.GetProperty("server").GetString()!;
        var pc = p.GetProperty("pc").GetInt32();
        var club = p.GetProperty("clubId").GetInt64();
        var hwid = p.GetProperty("hwid").GetString();
        // The fresh nonce binds this signed response to this request. Start the
        // remaining time budget before transmission so network delay cannot extend it.
        long issuedAt = p.GetProperty("issuedAt").GetInt64();
        long expires = p.GetProperty("expires").GetInt64();
        if (issuedAt <= 0 || expires <= issuedAt || expires - issuedAt > 600000 || started < 0 || started > Environment.TickCount64)
            throw new InvalidOperationException("R04 • Kodning amal qilish vaqti tasdiqlanmadi. Yangi kod oling.");
        if (p.GetProperty("kind").GetString() != "KIOSK_REBIND_V1" || p.GetProperty("nonce").GetString() != nonce ||
            pc is < 1 or > 9999 || club <= 0 || string.IsNullOrWhiteSpace(hwid) ||
            !IPAddress.TryParse(host, out var address) || !Private(address) || address.ToString() != host)
            throw new InvalidDataException();
        var (ip, mac) = route(new Uri("ws://" + host + ":5000/ws"));
        if (ip == host || p.GetProperty("device").GetString() != Device(nonce, ip, mac))
            throw new InvalidOperationException("R05 • Kassa bilan bog‘langan tarmoq kartasi yoki PC manzili mos kelmadi.");
        var result = new DeskBinding(pc, host, club, hwid) { Deadline = started + (expires - issuedAt) };
        result.CheckDeadline();
        return result;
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
            CheckDeadline();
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
                throw new InvalidOperationException("R08 • Boshqa klubga biriktirilgan. O‘zgartirilmadi.");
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
            CheckDeadline();
            KioskPolicy.WriteAtomic(path, config, path + ".repair-" + Guid.NewGuid().ToString("N") + ".bak");
            if (!JsonNode.DeepEquals(config, JsonNode.Parse(File.ReadAllText(path)))) throw new IOException();
        }
    }
}
