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
            if (File.Exists(path+".desk") && (original==null || Previous(original)!=Previous(next)))
                File.Move(path+".desk",path+".desk.retired",true);
            if (original == null) File.Move(temp, path);
            else File.Replace(temp, path, null);
            if (File.ReadAllText(path) != next)
                throw new IOException("Saqlangan klient sozlamalarini tasdiqlab bo‘lmadi.");
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    public static (string name,string server) Previous(string text)
    {
        var config = JsonNode.Parse(text, new JsonNodeOptions { PropertyNameCaseInsensitive=true })!.AsObject();
        string first = config["pcNumber"]?.ToString().Trim() ?? "";
        string second = config["workstationName"]?.ToString().Trim() ?? "";
        string Digits(string value) => System.Text.RegularExpressions.Regex.Match(value,"[0-9]+").Value.TrimStart('0');
        string name = first.Length>0 && second.Length>0 && Digits(first)!=Digits(second)
            ? "" : second.Length>0 ? second : first;
        return (name,Softech.Networking.ServerAddress.Display(config["serverUrl"]?.ToString() ?? ""));
    }

    public static string Merge(string? previous, string serverUrl, string workstation)
    {
        serverUrl = Softech.Networking.ServerAddress.Normalize(serverUrl);
        if (string.IsNullOrWhiteSpace(workstation) || workstation.Length>100 || workstation.Any(char.IsControl) ||
            !int.TryParse(System.Text.RegularExpressions.Regex.Match(workstation,"[0-9]+").Value,out int pc) || pc is <1 or >9999)
            throw new ArgumentException("Stol raqamini kiriting. Masalan, PC-05.");
        var config = previous == null ? new JsonObject() :
            JsonNode.Parse(previous) as JsonObject ?? throw new ArgumentException("Mavjud config.json yaroqsiz. Uni tekshiring.");
        foreach (var key in config.Select(x=>x.Key).ToArray())
            if (key.Equals("serverUrl",StringComparison.OrdinalIgnoreCase) || key.Equals("pcNumber",StringComparison.OrdinalIgnoreCase)
                || key.Equals("workstationName",StringComparison.OrdinalIgnoreCase)) config.Remove(key);
        config["serverUrl"] = serverUrl;
        config["pcNumber"] = workstation;
        config["workstationName"] = workstation;
        config["heartbeatIntervalSeconds"] ??= 5;
        config["updateIdleSeconds"] ??= 10;
        return config.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
    }
}
