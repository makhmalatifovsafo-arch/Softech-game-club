using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace NetCafeClient.Services.Games;

// Steam and standalone installs are different sources. Never use an exe or command from a manifest.
public sealed record ClubTitle(int Id, string Name, string Genre, string Installation,
    string Manifest, BitmapImage? Cover, string? Scene, string? Executable=null)
{
    public bool Installed => File.Exists(Manifest) && Directory.Exists(Installation) && (Executable==null||LocalGames.ValidExecutable(Executable,Installation));
    public string Key => Executable??Id.ToString();
    public string Platform => Executable==null?"Steam":"Lokal";
    public string Category => Genre switch
    {
        "Taktik shooter" or "Shooter" or "Battle royale" => "Shuter",
        "MOBA" => "Strategiya",
        "Ochiq dunyo" or "Survival" => "Sarguzasht",
        "Fighting" => "Jang",
        "O‘yin" or "Kompyuter o‘yini" => "Boshqa",
        _ => Genre
    };
}

public static class ClubLibrary
{
    private static readonly (int Id,string Name,string Genre)[] Catalogue =
    {
        (730,"Counter-Strike 2","Taktik shooter"),(578080,"PUBG: Battlegrounds","Battle royale"),
        (570,"Dota 2","MOBA"),(1172470,"Apex Legends","Battle royale"),
        (271590,"Grand Theft Auto V","Ochiq dunyo"),(3240220,"GTA V Enhanced","Ochiq dunyo"),
        (252490,"Rust","Survival"),(1174180,"Red Dead Redemption 2","Sarguzasht"),
        (1938090,"Call of Duty","Shooter"),(359550,"Rainbow Six Siege","Taktik shooter"),
        (440,"Team Fortress 2","Shooter"),(236390,"War Thunder","Simulyator"),
        (1085660,"Destiny 2","Shooter"),(550,"Left 4 Dead 2","Shooter"),
        (10,"Counter-Strike","Taktik shooter"),(240,"Counter-Strike: Source","Taktik shooter"),
        (413150,"Stardew Valley","Simulyator"),(1222670,"The Sims 4","Simulyator"),
        (1245620,"Elden Ring","RPG"),(1091500,"Cyberpunk 2077","RPG"),
        (227300,"Euro Truck Simulator 2","Simulyator"),(1551360,"Forza Horizon 5","Poyga"),
        (1811260,"FIFA 23","Sport"),(2195250,"EA Sports FC 24","Sport"),
        (2669320,"EA Sports FC 25","Sport"),(3405690,"EA Sports FC 26","Sport"),
        (1665460,"eFootball","Sport"),(976310,"Mortal Kombat 11","Fighting"),
        (1971870,"Mortal Kombat 1","Fighting"),(1778820,"Tekken 8","Fighting"),
        (230410,"Warframe","Shooter"),(2357570,"Overwatch 2","Shooter"),
        (105600,"Terraria","Sarguzasht"),(945360,"Among Us","Jamoaviy"),
        (813780,"Age of Empires II: Definitive Edition","Strategiya"),
        (289070,"Sid Meier's Civilization VI","Strategiya"),(1466860,"Age of Empires IV","Strategiya"),
        (1544360,"LEGO Builder's Journey","Bolalar uchun")
    };

    internal static IReadOnlyList<ClubTitle> Samples()
    {
        int[] ids={730,578080,570,1172470,271590,1245620,1091500,1174180,252490,1551360,
            359550,813780,1544360,2357570,2669320,227300,413150,105600,550,945360};
        return ids.Select(id=>{
            var entry=Catalogue.Single(c=>c.Id==id);
            // No manifest, executable or installation path. Sample cards can never start a game.
            return new ClubTitle(id,entry.Name,entry.Genre,"","",null,null);
        }).ToArray();
    }
    private static string SteamFolder()
    {
        foreach(var (hive,path,value) in new[]{
            (Registry.CurrentUser,@"Software\Valve\Steam","SteamPath"),
            (Registry.LocalMachine,@"SOFTWARE\WOW6432Node\Valve\Steam","InstallPath")})
        {
            try
            {
                using var key=hive.OpenSubKey(path);
                if(key?.GetValue(value) is string dir && Local(dir) && Directory.Exists(dir))return dir.Replace('/','\\');
            }
            catch (Exception e) when(e is UnauthorizedAccessException or System.Security.SecurityException or IOException){}
        }
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),"Steam");
    }
    private static bool Local(string s) => s.Length>=3 && char.IsAsciiLetter(s[0]) && s[1]==':' && (s[2]=='/'||s[2]=='\\');
    private static string Read(string path)
    {
        try { if(new FileInfo(path) is {Exists:true,Length: < 1048576})return File.ReadAllText(path); }
        catch (Exception e) when(e is IOException or UnauthorizedAccessException){}
        return "";
    }
    private static string Field(string text,string name) =>
        Regex.Match(text,"\""+name+"\"\\s*\"([^\"\\r\\n]+)\"",RegexOptions.IgnoreCase).Groups[1].Value;

    private static readonly Dictionary<string,(int Id,string Name,string Genre)> ByName =
        Catalogue.ToDictionary(c=>LocalGames.Key(c.Name));
    internal static (int Id,string Genre) Identify(string name)
    {
        var key=LocalGames.Key(name);
        if(ByName.TryGetValue(key,out var game))return (game.Id,game.Genre);
        // Match whole normalized names only. A launcher or an unknown title gets no family tag.
        return key switch
        {
            "cs2" => (730,"Taktik shooter"),
            "gtav" or "gta5" => (271590,"Ochiq dunyo"),
            "csgo" or "cs16" or "counterstrike16" or "valorant" or "pointblank" or "warface" => (0,"Taktik shooter"),
            "pubg" or "fortnite" => (0,"Battle royale"),
            "warcraftiii" or "warcraft3" or "starcraftii" or "starcraft2" or "ageofempires2" or
            "ageofempiresii" or "commandconquergenerals" or "generalszerohour" or "redalert2" => (0,"Strategiya"),
            "leagueoflegends" => (0,"MOBA"),
            "needforspeedmostwanted" or "needforspeedunderground2" or "assettocorsa" or "forzahorizon4" => (0,"Poyga"),
            "fifa19" or "fifa22" or "pes2017" or "pes2021" or "rocketleague" => (0,"Sport"),
            "minecraft" or "minecraftjavaedition" or "gtasanandreas" or "grandtheftautosanandreas" => (0,"Sarguzasht"),
            "pawpatrolonaroll" or "pawpatrolworld" or "puttputtsavesthezoo" or "myfriendpeppapig" => (0,"Bolalar uchun"),
            _ => (0,"O‘yin")
        };
    }
    public static IReadOnlyList<ClubTitle> Discover(string? steam=null, IEnumerable<string>? folders=null)
    {
        steam??=SteamFolder();
        var roots=new HashSet<string>(StringComparer.OrdinalIgnoreCase){Path.Combine(steam,"steamapps")};
        foreach(Match m in Regex.Matches(Read(Path.Combine(steam,"steamapps","libraryfolders.vdf")),"\"path\"\\s*\"([^\"\\r\\n]+)\""))
        {
            string dir=m.Groups[1].Value.Replace(@"\\",@"\");
            if(Local(dir)&&roots.Count<24)roots.Add(Path.Combine(dir,"steamapps"));
        }
        var results=new List<ClubTitle>();
        foreach(var root in roots)
        {
          string[] manifests;
          try { manifests=Directory.GetFiles(root,"appmanifest_*.acf"); }
          catch (Exception e) when(e is IOException or UnauthorizedAccessException or ArgumentException){continue;}
          foreach(var path in manifests.Take(1000))
          {
            var file=Path.GetFileNameWithoutExtension(path);
            if(!int.TryParse(file["appmanifest_".Length..],out var id)||id<=0||id is 228980 or 250820 or 431960 or 1070560||
                results.Any(g=>g.Id==id))continue;
            var data=Read(path);
            if(data.Length==0||Field(data,"appid")!=id.ToString()||
                !int.TryParse(Field(data,"StateFlags"),out var flags)||(flags&4)==0)continue;
            var folder=Field(data,"installdir");
            if(string.IsNullOrWhiteSpace(folder)||folder is "." or ".."||folder.IndexOfAny(Path.GetInvalidFileNameChars())>=0)continue;
            var installed=Path.Combine(root,"common",folder);
            if(!Directory.Exists(installed))continue;
            var cache=Path.Combine(steam,"appcache","librarycache",id.ToString());
            var dirs=new List<string>{cache};
            try { if(Directory.Exists(cache))dirs.AddRange(Directory.EnumerateDirectories(cache).Take(36)); }
            catch(Exception e) when(e is IOException or UnauthorizedAccessException){}
            string? Art(params string[] names) => names.SelectMany(n=>dirs.Select(d=>Path.Combine(d,n+".jpg")))
                .FirstOrDefault(File.Exists);
            var scene=Art("library_hero","library_header","header");
            var title=Field(data,"name").Trim();
            var known=Catalogue.FirstOrDefault(c=>c.Id==id);
            if(title.Length is 0 or >100||title.Any(char.IsControl))title=known.Name??"";
            if(title==""||Regex.IsMatch(title,@"\b(server|SDK|tools|editor|redistributables|soundtrack|wallpaper|development kit|dedicated|benchmark|proton|runtime|source filmmaker)\b",RegexOptions.IgnoreCase))continue;
            results.Add(new(id,title,known.Genre??Identify(title).Genre,installed,path,Image(Art("library_header","header","library_hero","library_600x900"),560),scene));
          }
        }
        results.Sort((a,b)=>string.Compare(a.Name,b.Name,StringComparison.CurrentCultureIgnoreCase));
        LocalGames.Add(results,folders??LocalGames.Roots());
        return results;
    }
    public static BitmapImage? Image(string? path,int width)
    {
        if(path==null)return null;
        try
        {
            using var file=File.OpenRead(path);
            if(file.Length>12000000)return null;
            var bitmap=new BitmapImage();
            bitmap.BeginInit();bitmap.CacheOption=BitmapCacheOption.OnLoad;
            bitmap.DecodePixelWidth=width;bitmap.StreamSource=file;bitmap.EndInit();
            bitmap.Freeze();return bitmap;
        }
        catch(Exception){return null;} // Missing or corrupt local artwork never blocks the kiosk.
    }
    public static bool TryPlay(ClubTitle game,Func<bool> active,Action<string> open)
    {
        if(!game.Installed||!active())return false;
        if(game.Executable==null && (game.Id<=0||Field(Read(game.Manifest),"appid")!=game.Id.ToString()))return false;
        open(game.Executable??("steam://rungameid/"+game.Id));
        return true;
    }
}
