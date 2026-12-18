using System;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ClientSetup;

public static class ClientSetupConfiguration
{
    public static string FromSelectedFolder(string folder)
    {
        string path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(folder));
        return string.Equals(Path.GetFileName(path), "SoftechClient", StringComparison.OrdinalIgnoreCase)
            ? path : Path.Combine(path, "SoftechClient");
    }

    public static string? ReadExisting(string path)
    {
        try { return File.ReadAllText(path); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    public static void SaveVerified(string path, string? original, string next)
    {
        string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(System.Text.Encoding.UTF8.GetBytes(next));
                file.Flush(true);
            }
            if (File.ReadAllText(temp) != next || ReadExisting(path) != original)
                throw new IOException("Sozlamalar o‘zgargan. O‘rnatishni qayta boshlang.");
            if (original == null) File.Move(temp, path);
            else File.Replace(temp, path, null);
            if (File.ReadAllText(path) != next)
                throw new IOException("Saqlangan klient sozlamalarini tasdiqlab bo‘lmadi.");
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    public static string Merge(string? previous, string serverUrl, string workstation)
    {
        serverUrl = Softech.Networking.ServerAddress.Normalize(serverUrl);
        if (string.IsNullOrWhiteSpace(workstation)) throw new ArgumentException("Stol nomini kiriting.");
        var config = previous == null ? new JsonObject() :
            JsonNode.Parse(previous) as JsonObject ?? throw new ArgumentException("Mavjud config.json yaroqsiz. Uni tekshiring.");
        config["serverUrl"] = serverUrl;
        config["pcNumber"] = workstation;
        config["workstationName"] = workstation;
        config["heartbeatIntervalSeconds"] ??= 5;
        config["updateIdleSeconds"] ??= 10;
        return config.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
    }
}
