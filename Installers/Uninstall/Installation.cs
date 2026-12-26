using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Runtime.InteropServices;
using Softech.Updates;

[assembly:DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
namespace Softech.Remove;

internal sealed record Installation(string Root, PackageManifest Manifest)
{
    public bool Server=>Manifest.Kind=="server";
    public string Main=>UninstallRegistration.MainExe(Server);
    public string PathOf(string relative)=>PackageManifest.ChildPath(Root,relative);
    public static Installation Read(string directory)
    {
        string root=Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory));
        if(root==Path.GetPathRoot(root)||root.StartsWith(@"\\")||
            new[]{Environment.SpecialFolder.Windows,Environment.SpecialFolder.ProgramFiles,Environment.SpecialFolder.UserProfile,Environment.SpecialFolder.System}
            .Any(f=>UninstallRegistration.Same(Environment.GetFolderPath(f),root)))
            throw new InvalidDataException("Dastur uchun alohida lokal papka kerak.");
        string index=PackageManifest.ChildPath(root,"update-package.json");
        var manifest=JsonSerializer.Deserialize<PackageManifest>(File.ReadAllText(index),PackageManifest.JsonOptions)
            ??throw new InvalidDataException("Dastur ro‘yxati topilmadi.");
        var app=new Installation(root,manifest);
        if(manifest.Kind is not ("server" or "client") || !Version.TryParse(manifest.Version,out _) ||
           !manifest.Files.ContainsKey(app.Main)|| !manifest.Files.ContainsKey(UninstallRegistration.Tool) ||
           !manifest.Files.ContainsKey("SoftechUpdater.exe") ||
           (app.Server && !manifest.Files.ContainsKey("src/server.js")) ||
           File.Exists(app.PathOf(UninstallRegistration.MainExe(!app.Server))))
            throw new InvalidDataException("Paket turi mos kelmadi. Mos Setup orqali qayta o‘rnating.");
        return app;
    }

    internal static bool MatchesHash(string file,string expected)
    {
        using var stream=new FileStream(file, FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete);
        return Convert.ToHexString(SHA256.HashData(stream)).Equals(expected,StringComparison.OrdinalIgnoreCase);
    }

    public List<string> OwnedFiles(Action<string> keep)
    {
        var list=new List<string>();
        var unique=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach(var (key,digest) in Manifest.Files)
        {
            var rel=key.Replace('\\','/');
            if(rel.Split('/').Any(p=>p is "" or "." or ".." || p.EndsWith('.') || p.EndsWith(' ')) ||
                !unique.Add(rel) || rel.Equals("update-package.json",StringComparison.OrdinalIgnoreCase) ||
                PackageManifest.Preserved(rel) || rel.StartsWith(".",StringComparison.Ordinal) ||
                digest.Length!=64 || !digest.All(Uri.IsHexDigit))
                throw new InvalidDataException("Paketdagi fayl yo‘li yoki nazorat qiymati noto‘g‘ri.");
            var path=PathOf(rel);
            if(!File.Exists(path))continue;
            if(!MatchesHash(path,digest))
            {
                if(rel==Main || rel==UninstallRegistration.Tool || rel=="SoftechService.exe" || rel=="runtime/node.exe")
                    throw new IOException("Asosiy fayl o‘zgargan. Mos Setup bilan tiklang va qayta urining.");
                keep(rel);
                continue;
            }
            if(!rel.Equals(UninstallRegistration.Tool,StringComparison.OrdinalIgnoreCase))list.Add(rel);
        }
        if(Server && File.Exists(PathOf(".service/SoftechService.exe")))
        {
            // Installed separately by setup. An OTA can retain an older service host.
            if(Manifest.Files.TryGetValue("SoftechService.exe",out var digest) &&
               MatchesHash(PathOf(".service/SoftechService.exe"),digest))list.Add(".service/SoftechService.exe");
            else keep(".service/SoftechService.exe");
        }
        list.Add("update-package.json");
        return list;
    }

    internal bool Running(string relative)
    {
        bool running=false;
        foreach(var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(relative)))
        using(process)
        {
            string path=ServerService.ProcessPath(process.Id);
            if(path.Length!=0 && !UninstallRegistration.Same(path,PathOf(relative)))continue;
            try { if(!process.HasExited)running=true; }
            catch(InvalidOperationException) { /* already gone */ }
        }
        return running;
    }

    public void RequireClosed()
    {
        if(Running("SoftechUpdater.exe"))throw new IOException("Yangilanish tugashini kuting.");
        if(Running(Main))throw new IOException(Server ? "Kassa oynasini yoping va qayta urinib ko‘ring." :
            "Klient ishlayapti. Seansni yakunlang. Softech Shell’da admin paroli bilan «Texnik xizmat» → «Klientni yopish»ni bosing. Oddiy rejimda «Dasturdan chiqish»ni tanlang.");
    }

    public FileStream Lock(string relative)
    {
        string path=PathOf(relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        return new FileStream(path,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
    }
}

// Only exact verified files move. No recursive deletion and no user-supplied target.
internal sealed class RemovalStage(Installation app) : IDisposable
{
    private readonly string folder=".remove-"+Guid.NewGuid().ToString("N");
    private readonly List<(string original,string staged)> files=new();
    private bool committed;
    public void Move(IEnumerable<string> names)
    {
        foreach(var relative in names)
        {
            var original=app.PathOf(relative);
            var staged=app.PathOf(folder+"/"+relative);
            Directory.CreateDirectory(Path.GetDirectoryName(staged)!);
            File.Move(original,staged);
            files.Add((original,staged));
        }
    }
    public void Commit()=>committed=true;
    public void Dispose()
    {
        var dirs=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var failures=new List<Exception>();
        foreach(var (original,staged) in files.AsEnumerable().Reverse())
        {
            try
            {
                if(committed) File.Delete(staged);
                else File.Move(staged,original);
            }
            catch(Exception e){failures.Add(e);}
            foreach(string path in committed?new[]{original,staged}:new[]{staged})
            {
                for(var dir=Path.GetDirectoryName(path); dir!=null&&!UninstallRegistration.Same(dir,app.Root); dir=Path.GetDirectoryName(dir))
                    dirs.Add(dir);
            }
        }
        foreach(var dir in dirs.OrderByDescending(d=>d.Length))
        {
            try{Directory.Delete(dir,false);}catch(IOException){}catch(UnauthorizedAccessException){}
        }
        if(failures.Count>0)throw new IOException("Ba’zi fayllar band. Saqlangan papka • "+app.PathOf(folder),failures[0]);
    }
}
