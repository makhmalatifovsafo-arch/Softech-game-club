using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Text.Json;

namespace Softech.Updates;

public static class LicensePreflight
{
    private const string Script="src/services/licensePreflight.js";
    private static readonly string[] Files = {
        "runtime/node.exe","package.json",Script,"src/services/hwidService.js",
        "src/services/durableJson.js","src/services/emergencyLicense.js",
        "src/services/offlinePolicy.js","src/services/serverConfig.js","src/services/cloudUrl.js"
    };
    public static bool Required(string root)
    {
        // A registered installation may have lost both license files.
        if(File.Exists(PackageManifest.ChildPath(root,"netcafe.db")))return true;
        foreach(var name in new[]{"softech_license.sig","machine-binding.json","machine-binding.json.last-good"})
            if(File.Exists(PackageManifest.ChildPath(root,"data/"+name)))return true;
        return false;
    }

    public static void CheckInstaller(Stream payload,string target)
    {
        // Only extract the embedded verifier and its dependencies before stopping the service.
        var temp=Directory.CreateTempSubdirectory("Softech-License-");
        try {
            using var zip=new ZipArchive(payload,ZipArchiveMode.Read,true);
            foreach(var relative in Files){
                string path=PackageManifest.ChildPath(temp.FullName,relative);
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                var entry=zip.GetEntry(relative)??throw new InvalidDataException("LICENSE_PREFLIGHT: Server paketi to‘liq emas.");
                entry.ExtractToFile(path);
            }
            Run(temp.FullName,target);
        }finally{try{temp.Delete(true);}catch(IOException){}}
    }

    public static void Verify(string source,string target,PackageManifest package)
    {
        if(!Required(target))return;
        foreach(var relative in Files)
            if(!package.Files.ContainsKey(relative))throw new InvalidDataException("LICENSE_PREFLIGHT: Server paketi to‘liq emas.");
        Run(source,target);
    }

    private static void Run(string source,string target)
    {
        var start=new ProcessStartInfo(PackageManifest.ChildPath(source,"runtime/node.exe")){
            WorkingDirectory=source,UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true
        };
        start.Environment.Remove("NODE_OPTIONS");
        start.Environment.Remove("NODE_PATH");
        start.ArgumentList.Add("--no-warnings");
        start.ArgumentList.Add(PackageManifest.ChildPath(source,Script));
        start.ArgumentList.Add(Path.GetFullPath(target));
        using var process=Process.Start(start)??throw new IOException("LICENSE_PREFLIGHT: Tekshiruv boshlanmadi.");
        var read=process.StandardError.ReadToEndAsync();
        if(!process.WaitForExit(30000)){
            try{process.Kill(true);}catch(InvalidOperationException){}
            throw new IOException("LICENSE_PREFLIGHT: Qurilma tekshiruvi kechikdi. Eski versiya saqlandi.");
        }
        if(process.ExitCode==0)return;
        string reason=read.GetAwaiter().GetResult().Trim();
        if(!System.Text.RegularExpressions.Regex.IsMatch(reason,"^LICENSE_PREFLIGHT_[A-Z_]{1,40}$"))reason="LICENSE_PREFLIGHT";
        throw new InvalidDataException(reason+": Litsenziya mosligi tasdiqlanmadi. Avvalgi versiya saqlandi.");
    }
}
