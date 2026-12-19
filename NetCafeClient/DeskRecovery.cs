using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Softech.Networking;

namespace NetCafeClient;

// The recovery file is bound to this Windows user and installation. Never restore
// a password verifier, an active session or a tariff from an older snapshot.
internal sealed record DeskSnapshot(string Device, string Name, string Url, string Mac,
    string? ServerKey, long Club, string? Hwid, long Revision);

internal static class DeskRecovery
{
    internal static string DeviceId()
    {
        // Only a domain-separated pseudonym goes to the cashier, never the Windows GUID.
        try
        {
            using var hive = Microsoft.Win32.RegistryKey.OpenBaseKey(Microsoft.Win32.RegistryHive.LocalMachine,
                Microsoft.Win32.RegistryView.Registry64);
            using var key = hive.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
            if (Guid.TryParse(key?.GetValue("MachineGuid")?.ToString(), out var guid) && guid != Guid.Empty)
                return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"Softech/desk/v1/{guid:N}")));
        }
        catch { }
        return "";
    }

    private static byte[] Entropy(string path) =>
        Encoding.UTF8.GetBytes("Softech/client/v1/" + Path.GetFullPath(path).ToUpperInvariant());

    internal static DeskSnapshot? Read(string path, string device)
    {
        try
        {
            if (device.Length != 64 || new FileInfo(path + ".desk").Length > 16384) return null;
            var raw = ProtectedData.Unprotect(File.ReadAllBytes(path + ".desk"), Entropy(path), DataProtectionScope.CurrentUser);
            var saved = JsonSerializer.Deserialize<DeskSnapshot>(raw);
            return saved?.Device == device && Number(saved.Name)>0 && ServerAddress.Normalize(saved.Url)==saved.Url ? saved : null;
        }
        catch { return null; }
    }

    // Retire the old binding before an explicit desk change. A subsequent
    // crash must not bring the previous machine's route back.
    internal static void Retire(string path)
    {
        if (File.Exists(path+".desk")) File.Move(path+".desk",path+".desk.retired",true);
    }

    internal static void Remember(string path, DeskSnapshot next)
    {
        if (next.Device.Length != 64) throw new IOException();
        if (Read(path, next.Device) == next) return;
        var data = ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(next), Entropy(path), DataProtectionScope.CurrentUser);
        string tmp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var file = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(data);
                file.Flush(true);
            }
            File.Move(tmp, path + ".desk", true);
            if (Read(path, next.Device) != next) throw new IOException();
        }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }

    internal static int Number(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > 100 || value.Any(char.IsControl)) return 0;
        var digits = Regex.Match(value, "[0-9]+").Value;
        return int.TryParse(digits, out var n) && n is > 0 and <= 9999 ? n : 0;
    }

    private static string Field(JsonObject obj, string name)
    {
        var values = obj.Where(pair => pair.Key.Equals(name, StringComparison.OrdinalIgnoreCase)).ToArray();
        if (values.Length == 0) return "";
        if (values.Length != 1 || values[0].Value is not JsonValue value) throw new InvalidDataException();
        return value.ToString().Trim();
    }

    internal static ConfigModel Parse(JsonObject obj)
    {
        string pc = Field(obj, "pcNumber"), alias = Field(obj, "workstationName");
        string name = alias.Length > 0 ? alias : pc;
        if (Number(name)==0 || (pc.Length>0 && Number(pc)!=Number(name))) throw new InvalidDataException();
        var interval = Field(obj, "heartbeatIntervalSeconds");
        if (interval != "" && !int.TryParse(interval, out _)) throw new InvalidDataException();
        return new ConfigModel { RawPcNumber = name, ServerUrl = ServerAddress.Normalize(Field(obj, "serverUrl")),
            HeartbeatIntervalSeconds = interval == "" ? 5 : Math.Clamp(int.Parse(interval), 1, 5) };
    }

    internal static void SetRoute(JsonObject obj, string name, string url, int interval = 5)
    {
        string[] fields = ["pcNumber","workstationName","serverUrl","heartbeatIntervalSeconds"];
        foreach (string key in obj.Select(p=>p.Key).Where(k=>fields.Contains(k,StringComparer.OrdinalIgnoreCase)).ToArray())
            obj.Remove(key);
        obj["pcNumber"] = name;
        obj["workstationName"] = name;
        obj["serverUrl"] = url;
        obj["heartbeatIntervalSeconds"] = interval;
    }

    internal static bool Compatible(JsonObject obj, DeskSnapshot saved)
    {
        if (obj["kioskPolicy"] is not { } policy) return true;
        return policy["clubId"]?.GetValue<long>() == saved.Club && policy["hwid"]?.GetValue<string>() == saved.Hwid;
    }

    internal static ConfigModel Load(string path, string device, out DeskSnapshot? saved, out string? issue)
    {
        lock (KioskPolicy.ConfigLock)
        {
            saved = Read(path, device);
            issue = null;
            try
            {
                if (saved==null && File.Exists(path+".desk")) throw new InvalidDataException();
                string? original;
                try { original = File.ReadAllText(path); } catch (FileNotFoundException) { original = null; }
                JsonObject? obj = null;
                try { if (original != null) obj = JsonNode.Parse(original) as JsonObject; }
                catch (JsonException) { }
                if (obj != null)
                {
                    try
                    {
                        var model = Parse(obj);
                        if (saved != null && (model.PcNumber != saved.Name || model.ServerUrl != saved.Url || !Compatible(obj,saved)))
                            throw new InvalidOperationException("Desk needs confirmation");
                        return model;
                    }
                    catch (Exception ex) when (ex is InvalidDataException or ArgumentException or JsonException) { }
                }
                if (saved == null) throw new InvalidDataException();
                obj ??= new JsonObject();
                if (!Compatible(obj,saved)) throw new InvalidDataException();
                var names = new[] { Field(obj,"pcNumber"), Field(obj,"workstationName") }.Select(Number).Where(n=>n>0).ToList();
                if (names.Count>0 && !names.Contains(Number(saved.Name))) throw new InvalidDataException();
                if (Field(obj,"serverUrl") is {Length:>0} url && Uri.TryCreate(url,UriKind.Absolute,out _) && url!=saved.Url)
                    throw new InvalidDataException();
                if (saved.Club>0 && obj["kioskPolicy"] == null)
                    obj["kioskPolicy"] = new JsonObject { ["clubId"]=saved.Club, ["hwid"]=saved.Hwid, ["revision"]=saved.Revision };
                SetRoute(obj,saved.Name,saved.Url);
                if (original == null ? File.Exists(path) : File.ReadAllText(path) != original) throw new IOException();
                KioskPolicy.WriteAtomic(path,obj,original == null ? null : path + ".damaged-" + Guid.NewGuid().ToString("N") + ".bak");
                if (!JsonNode.DeepEquals(obj, JsonNode.Parse(File.ReadAllText(path)))) throw new IOException();
                issue = "RESTORED";
                return Parse(obj);
            }
            catch
            {
                issue = "CONFIG";
                saved = null;
                return new ConfigModel { ServerUrl = "" };
            }
        }
    }
}
