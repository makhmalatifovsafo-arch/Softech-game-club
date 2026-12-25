using System.IO;
using System.Diagnostics;
using System.Net.Http;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using Softech.Updates;

namespace Softech.Remove;

internal record ClubIdentity(long Id,string Name,string Device,JsonElement Signed);
internal record EraseReply(string phase="",string? token=null,string? error=null);
internal record EraseReceipt(long Id,string Token,string LicenseHash,string DatabaseHash,bool Stopped,bool Cleaned);
internal sealed partial class Removal
{
    private const string Marker=".softech-erasure.pending";
    private const string Signature="data/softech_license.sig";
    private static readonly HttpClient Http=new(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false})
        {BaseAddress=new Uri("https://softech-game-club.vercel.app/"),Timeout=TimeSpan.FromSeconds(28)};
    public bool Pending=>app.Server && File.Exists(app.PathOf(Marker));

    public ClubIdentity Identity()
    {
        if(!app.Server)throw new UnauthorizedAccessException();
        try
        {
            using var doc=JsonDocument.Parse(File.ReadAllBytes(app.PathOf(Signature)));
            var data=doc.RootElement.GetProperty("payload");
            long id=data.GetProperty("clubId").GetInt64();
            var device=data.GetProperty("hardwareFingerprint").GetString();
            if(id<=0 || string.IsNullOrWhiteSpace(device))throw new InvalidDataException();
            return new(id,data.GetProperty("clubName").GetString()??"",device,doc.RootElement.Clone());
        }
        catch{throw new IOException("Kassaning imzolangan litsenziyasi topilmadi. Klubni to‘liq o‘chirish mumkin emas.");}
    }

    internal static async Task<EraseReply> Post(object body)
    {
        try
        {
            using var res=await Http.PostAsJsonAsync("api/club-erasure",body);
            var reply=await res.Content.ReadFromJsonAsync<EraseReply>();
            if(!res.IsSuccessStatusCode || string.IsNullOrEmpty(reply?.phase))
                throw new IOException(reply?.error??"Bulut so‘rovni tasdiqlamadi.");
            return reply;
        }
        catch(Exception e) when(e is JsonException or HttpRequestException or TaskCanceledException)
        {throw new IOException("Bulutdan javob olinmadi. Internetni tekshiring va qayta urining.");}
    }

    private byte[] Entropy=>Encoding.UTF8.GetBytes("Softech erase v1 | "+app.Root.ToUpperInvariant());
    internal void SaveReceipt(EraseReceipt receipt)
    {
        var bytes=ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(receipt),Entropy,DataProtectionScope.CurrentUser);
        var temporary=app.PathOf(Marker+"-"+Guid.NewGuid().ToString("N")+".tmp");
        using(var file=new FileStream(temporary,FileMode.CreateNew,FileAccess.Write,FileShare.None)){file.Write(bytes);file.Flush(true);}
        File.Move(temporary,app.PathOf(Marker),true);
    }
    internal EraseReceipt Receipt()=>JsonSerializer.Deserialize<EraseReceipt>(ProtectedData.Unprotect(
        File.ReadAllBytes(app.PathOf(Marker)),Entropy,DataProtectionScope.CurrentUser))??throw new IOException("Tasdiq ma’lumoti o‘qilmadi.");

    private static string Hash(string file)
    {
        using var stream=File.OpenRead(file);
        return Convert.ToHexString(SHA256.HashData(stream));
    }

    // Never follow a junction, delete the selected root recursively or touch other games.
    private static IEnumerable<string> FilesUnder(string root,string relative)
    {
        string folder=PackageManifest.ChildPath(root,relative);
        if(!Directory.Exists(folder))yield break;
        if(File.GetAttributes(folder).HasFlag(FileAttributes.ReparsePoint))throw new IOException("Havola papka topildi. Tozalash to‘xtatildi.");
        foreach(string child in Directory.EnumerateFileSystemEntries(folder))
        {
            var attributes=File.GetAttributes(child);
            if(attributes.HasFlag(FileAttributes.ReparsePoint))throw new IOException("Havola fayl topildi. Tozalash to‘xtatildi.");
            string key=Path.GetRelativePath(root,child);
            if(attributes.HasFlag(FileAttributes.Directory))
            {
                foreach(var entry in FilesUnder(root,key))yield return entry;
            }
            else yield return PackageManifest.ChildPath(root,key);
        }
    }
    internal static IEnumerable<string> ClubFiles(Installation package,string? profileRoot=null)
    {
        if(!package.Server)throw new UnauthorizedAccessException();
        foreach(string folder in new[]{"data","logs","updates",".ota",".service"})
        foreach(var path in FilesUnder(package.Root,folder))
        {
            if(UninstallRegistration.Same(path,package.PathOf(".ota/update.lock")) ||
               UninstallRegistration.Same(path,package.PathOf("data/server-instance.db")))continue;
            yield return path;
        }
        foreach(string file in Directory.EnumerateFiles(package.Root))
        {
            var name=Path.GetFileName(file).ToLowerInvariant();
            if(name is "config.json" or "netcafe.db" or "netcafe.db-wal" or "netcafe.db-shm" or "netcafe.db-journal"
               or ".graceful_exit" || name.StartsWith("config.json.",StringComparison.Ordinal)
               || name.StartsWith("netcafe.db.",StringComparison.Ordinal)||name.StartsWith("netcafe.db-",StringComparison.Ordinal))
                yield return package.PathOf(Path.GetFileName(file));
        }
        if(!string.IsNullOrEmpty(profileRoot))
            foreach(var entry in FilesUnder(profileRoot,"SoftechCockpit/WebView2Data"))yield return entry;
    }
    private static void Preflight(IEnumerable<string> files)
    {
        foreach(var file in files)
        {
            if((File.GetAttributes(file)&(FileAttributes.ReparsePoint|FileAttributes.ReadOnly))!=0)
                throw new IOException("Himoyalangan fayl topildi • "+Path.GetFileName(file));
            using var handle=File.Open(file,FileMode.Open,FileAccess.Read,FileShare.None);
        }
    }
    internal static void DeleteClubFiles(Installation package,string? profileRoot=null)
    {
        var paths=ClubFiles(package,profileRoot).ToArray();
        Preflight(paths);
        // Leave the original identity and database until all other data is gone.
        foreach(var file in paths.OrderBy(p=>UninstallRegistration.Same(p,package.PathOf(Signature))?2:
                UninstallRegistration.Same(p,package.PathOf("netcafe.db"))?1:0))
            File.Delete(file);
        if(ClubFiles(package,profileRoot).Any())throw new IOException("Klub fayllari hali to‘liq o‘chmadi.");
    }

    public async Task<Result> Purge(string login,string password,string confirmation,IProgress<string> progress)
    {
        using var identity=WindowsIdentity.GetCurrent();
        if(!app.Server||!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator)||
           !UninstallRegistration.Same(Environment.ProcessPath,app.PathOf(UninstallRegistration.Tool)))
            throw new UnauthorizedAccessException("Bu amal faqat kassada Windows administratori uchun.");
        app.RequireClosed();
        string profile=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var receipt=Pending?Receipt():null;
        var warnings=new List<string>();
        int kept=0;
        bool restart=false;
        using(var maintenance=app.Lock(".ota/update.lock"))
        {
            if(receipt==null && Pending)throw new IOException("Avvalgi so‘rovni yakunlang.");
            if(ServerService.Exists && !ServerService.Installed(app.Root))throw new IOException("Boshqa kassa xizmati topildi.");
            if(receipt==null)
            {
                RequireNoPendingUpdate();
                if(!app.Manifest.Files.ContainsKey("SoftechService.exe")||!File.Exists(app.PathOf(app.Main)))
                    throw new IOException("To‘liq kassa paketi topilmadi. Avval Setup orqali tiklang.");
                var club=Identity();
                if(confirmation!="OCHIRISH "+club.Id||string.IsNullOrWhiteSpace(login)||string.IsNullOrEmpty(password))
                    throw new IOException("Klub raqami, egasining logini va parolini tekshiring.");
                CashierSafety.Check(app,false,club.Id,club.Device);
                progress.Report("Klub egasi va qurilma tekshirilyapti…");
                var auth=await Post(new{action="authorize",username=login.Trim(),password,confirmation,signedLicense=club.Signed});
                if(auth.phase!="authorized"||auth.token?.Length!=64)throw new IOException("Bulut ruxsat bermadi.");
                try
                {
                    if(ServerService.Installed(app.Root))
                    {
                        restart=Process.GetProcessesByName("SoftechService").Any(p=>{
                            using(p)return UninstallRegistration.Same(ServerService.ProcessPath(p.Id),app.PathOf(".service/SoftechService.exe"));
                        });
                        ServerService.StopAndWait(app.Root);
                    }
                    using var guard=app.Lock("data/server-instance.db");
                    app.RequireClosed();
                    CashierSafety.Check(app,false,club.Id,club.Device);
                    if(Identity().Signed.GetRawText()!=club.Signed.GetRawText())throw new IOException("Litsenziya o‘zgardi.");
                    var inventory=app.OwnedFiles(_=>{});
                    Preflight(inventory.Select(app.PathOf));
                    Preflight(ClubFiles(app,profile));
                    receipt=new(club.Id,auth.token,Hash(app.PathOf(Signature)),Hash(app.PathOf("netcafe.db")),restart,false);
                    SaveReceipt(receipt);
                    progress.Report("Klubning bulutdagi ma’lumotlari o‘chirilyapti…");
                    var committed=await Post(new{action="commit",token=receipt.Token});
                    if(committed.phase is "blocked" or "expired")
                    {
                        if((await Post(new{action="cancel",token=receipt.Token})).phase=="cancelled")
                            File.Delete(app.PathOf(Marker));
                        throw new IOException("Tasdiq eskirdi yoki klub holati o‘zgardi. Avval kassa bilan bulutni sinxronlang.");
                    }
                    if(committed.phase!="erased")throw new IOException("Bulut o‘chirishni tasdiqlamadi. Holatni tekshiring.");
                }
                catch
                {
                    if(!Pending && restart && ServerService.Installed(app.Root))ServerService.Command("start",ServerService.Name);
                    throw;
                }
            }
            else
            {
                // Cancel atomically if a previous commit never reached the cloud.
                var state=await Post(new{action="cancel",token=receipt.Token});
                if(state.phase=="cancelled")
                {
                    File.Delete(app.PathOf(Marker));
                    if(receipt.Stopped&&ServerService.Installed(app.Root))ServerService.Command("start",ServerService.Name);
                    throw new IOException("Klub o‘chirilmadi. Tasdiqlashni qayta boshlang.");
                }
                if(state.phase is not ("erased" or "sending" or "sent"))throw new IOException("O‘chirish tasdig‘i topilmadi. Texnik yordamga murojaat qiling.");
            }

            if(!receipt.Cleaned)
            {
                using var backend=app.Lock("data/server-instance.db");
                app.RequireClosed();
                if((File.Exists(app.PathOf(Signature)) && Hash(app.PathOf(Signature))!=receipt.LicenseHash) ||
                   (File.Exists(app.PathOf("netcafe.db")) && Hash(app.PathOf("netcafe.db"))!=receipt.DatabaseHash))
                    throw new IOException("Kassa bazasi yoki litsenziya o‘zgardi. Texnik yordamga murojaat qiling.");
                progress.Report("Mahalliy baza, zaxiralar va dastur fayllari tozalanyapti…");
                var inventory=app.OwnedFiles(_=>kept++);
                if(ServerService.Installed(app.Root))ServerService.Command("delete",ServerService.Name);
                foreach(var file in inventory.Where(x=>x!="update-package.json").OrderByDescending(x=>x==app.Main))
                    File.Delete(app.PathOf(file));
                DeleteClubFiles(app,profile);
                receipt=receipt with {Cleaned=true};
                SaveReceipt(receipt);
            }
        }
        foreach(var key in new[]{"data/server-instance.db",".ota/update.lock"})File.Delete(app.PathOf(key));
        if(ClubFiles(app,profile).Any()||File.Exists(app.PathOf(app.Main)))
            throw new IOException("Yangi fayllar paydo bo‘ldi. Texnik yordamga murojaat qiling.");
        progress.Report("Super Admin’ga yakuniy xabar yuborilyapti…");
        var response=await Post(new{action="finish",token=receipt.Token});
        foreach(var delay in new[]{3000,8000})
        {
            if(response.phase!="erased")break;
            progress.Report("Telegram xabarni qabul qilmadi. Qayta urinilyapti…");
            await Task.Delay(delay);
            response=await Post(new{action="finish",token=receipt.Token});
        }
        if(response.phase!="sent")throw new IOException("Ma’lumotlar o‘chirildi. Telegram hali tasdiqlamadi. Bir daqiqadan keyin qayta urining.");
        File.Delete(app.PathOf(Marker));
        File.Delete(app.PathOf("update-package.json"));
        return Cleanup(null,kept,warnings);
    }
}
