using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;

namespace NetCafeClient.Services.Games;

internal static class LocalGames
{
    internal static IEnumerable<string> Roots()
    {
        foreach(var drive in DriveInfo.GetDrives())
        {
            if(drive.DriveType!=DriveType.Fixed)continue;
            foreach(string name in new[]{"Games","GOG Games","Игры","Oyinlar","O'yinlar","Epic Games","Program Files\\Epic Games","Program Files (x86)\\GOG Galaxy\\Games"})
                yield return Path.Combine(drive.Name,name);
        }
    }
    internal static string Key(string value)=>Regex.Replace(value.ToLowerInvariant(),@"[^\p{L}\p{N}]","");
    internal static bool Match(string a,string b)=>Key(a)==Key(b);
    private static readonly Regex Helpers=new(@"(^|[\\/])(_?commonredist|directx|support|_?redist|prereq|__installer|tools|engine|bonus|unins|installer|anti.cheat|easyanticheat|battleye|webview|crash|updat|vc_redist|vcredist|dxsetup|setup|uninstall|repair|config|editor|benchmark|server|helper|report|dotnet|unitycrash|launcher|bootstrap|patch|activat|language|redistribut|cheat|modmanager)|(?:crash|helper|installer|updater|dedicated|launcher|editor|unins\d*|server|reporter|setup|config|tool|service)\.exe$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    private static readonly EnumerationOptions Options=new(){AttributesToSkip=FileAttributes.ReparsePoint|FileAttributes.Hidden|FileAttributes.System,IgnoreInaccessible=true};
    private static IEnumerable<string> Children(string path,bool dirs)
    {
        try{return (dirs?Directory.EnumerateDirectories(path,"*",Options):Directory.EnumerateFiles(path,"*.exe",Options)).Take(160).ToArray();}
        catch(Exception e) when(e is IOException or UnauthorizedAccessException or ArgumentException){return Array.Empty<string>();}
    }
    internal static bool ValidExecutable(string exe,string root)
    {
        try
        {
            if(!Path.IsPathFullyQualified(exe)||!char.IsAsciiLetter(exe[0])||exe[1]!=':'||exe.IndexOf(':',2)>=0||
                !exe.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)||!File.Exists(exe)||
                Helpers.IsMatch(Path.GetRelativePath(root,exe))||!Path.GetFullPath(exe).StartsWith(Path.GetFullPath(root).TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))return false;
            for(string? part=exe;part!=null;part=Path.GetDirectoryName(part))
                if((File.GetAttributes(part)&FileAttributes.ReparsePoint)!=0)return false;
            return true;
        }
        catch{return false;}
    }
    private static (string Exe,string Title)? Choose(string root)
    {
        var folder=Path.GetFileName(root);
        var queue=new Queue<(string Dir,int Depth)>();queue.Enqueue((root,0));
        int visited=0; double best=0;
        (string,string)? winner=null;
        while(queue.Count>0&&visited++<70)
        {
            var (dir,depth)=queue.Dequeue();
            foreach(var exe in Children(dir,false))
            {
                if(!ValidExecutable(exe,root))continue;
                var stem=Path.GetFileNameWithoutExtension(exe);
                string? title=null;
                try{title=FileVersionInfo.GetVersionInfo(exe).ProductName;}catch{}
                if(string.IsNullOrWhiteSpace(title)||title.Length>90||title.Contains("Unreal Engine")||title.Contains("Unity")||title=="Game"||title.Any(char.IsControl)) title=folder;
                double size;
                try{size=new FileInfo(exe).Length;}catch{continue;}
                double score=1+Math.Log10(1+size)-depth+(Match(stem,folder)?15:0)+(Match(title,stem)?6:0)+(stem.EndsWith("-Shipping",StringComparison.OrdinalIgnoreCase)?5:0);
                if(score>best){best=score;winner=(exe,title);}
            }
            if(depth<5)foreach(var child in Children(dir,true))
                if(!Helpers.IsMatch(Path.GetRelativePath(root,child)))queue.Enqueue((child,depth+1));
        }
        return winner;
    }
    private static IEnumerable<string> GameFolders(string root,bool selected)
    {
        if(selected&&(Children(root,false).Any(f=>!Helpers.IsMatch(Path.GetFileName(f)))||
            Directory.Exists(Path.Combine(root,"Binaries"))||Directory.Exists(Path.Combine(root,"bin"))))
            return new[]{root};
        return Children(root,true);
    }
    internal static void Add(List<ClubTitle> result,IEnumerable<string> folders,bool selected=false)
    {
        foreach(var dir in folders.Where(Directory.Exists).SelectMany(root=>GameFolders(root,selected)).Take(300))
        {
            if(Helpers.IsMatch(Path.GetFileName(dir))||Choose(dir) is not { } game)continue;
            string name=game.Title;
            if(name.Length==0||name.Any(char.IsControl))continue;
            if(result.Any(g=>Match(g.Name,name)||g.Executable==game.Exe))continue;
            var cover=new[]{"cover.jpg","header.jpg","poster.jpg","cover.png"}.Select(n=>Path.Combine(dir,n)).FirstOrDefault(File.Exists);
            var identity=ClubLibrary.Identify(name);
            result.Add(new(identity.Id,name,identity.Genre,dir,game.Exe,ClubLibrary.Image(cover,540),cover,game.Exe));
        }
    }
}
