using System.IO;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace NetCafeClient.Services.Games;

public static class GameCovers
{
    static readonly HttpClient Client=new(new HttpClientHandler {AllowAutoRedirect=false,UseCookies=false})
        {Timeout=TimeSpan.FromSeconds(6),MaxResponseContentBufferSize=2_000_000};
    static readonly string Cache=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Softech","Art-v1");
    public static async Task<ClubTitle> Fill(ClubTitle game,CancellationToken token)
    {
        if(game.Cover!=null)return game;
        try
        {
            int id=game.Id;
            var key=id>0?id.ToString():LocalGames.Key(game.Name);
            if(key.Length is <1 or >90)return game;
            var file=Path.Combine(Cache,"cover-"+key+".jpg");
            var cover=ClubLibrary.Image(file,550);
            if(cover!=null)return game with{Cover=cover,Scene=file};
            if(id==0)
            {
                if(!Regex.IsMatch(game.Name,@"^[\p{L}\p{N} .:'™®\-]{3,75}$"))return game;
                var address="https://store.steampowered.com/api/storesearch/?l=english&cc=us&term="+Uri.EscapeDataString(game.Name);
                using var doc=JsonDocument.Parse(await Client.GetByteArrayAsync(address,token));
                foreach(var item in doc.RootElement.GetProperty("items").EnumerateArray())
                {
                    if(item.GetProperty("type").GetString()!="app"||!LocalGames.Match(game.Name,item.GetProperty("name").GetString()??""))continue;
                    if(item.GetProperty("id").TryGetInt32(out id)&&id>0)break;
                }
            }
            if(id<=0)return game;
            var bytes=await Client.GetByteArrayAsync($"https://cdn.cloudflare.steamstatic.com/steam/apps/{id}/header.jpg",token);
            if(bytes.Length<3||bytes[0]!=255||bytes[1]!=216)return game;
            Directory.CreateDirectory(Cache);
            var temp=Path.Combine(Cache,Guid.NewGuid()+".tmp");
            try
            {
                await File.WriteAllBytesAsync(temp,bytes,token);
                cover=ClubLibrary.Image(temp,550);
                if(cover==null)return game;
                File.Move(temp,file,true);
                return game with{Cover=cover,Scene=file};
            }
            finally{File.Delete(temp);}
        }
        catch(Exception){return game;}
    }
}
