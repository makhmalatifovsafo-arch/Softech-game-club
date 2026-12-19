using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace NetCafeClient;

internal static class CashierDiscovery
{
    internal static string Challenge() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32));

    private static bool Signed(string key, string message, string signature)
    {
        if (key.Length!=124 || signature.Length!=88) return false;
        using var signer = ECDsa.Create();
        signer.ImportSubjectPublicKeyInfo(Convert.FromBase64String(key),out _);
        return signer.KeySize==256 && signer.VerifyData(Encoding.UTF8.GetBytes(message),
            Convert.FromBase64String(signature), HashAlgorithmName.SHA256,
            DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }

    internal static DeskSnapshot Verify(JsonElement packet, string challenge, string device,
        ConfigModel config, string mac, DeskSnapshot? saved)
    {
        var key = packet.GetProperty("key").GetString()!;
        var club = packet.GetProperty("club").GetInt64();
        var hwid = packet.GetProperty("hwid").GetString()!;
        int pc = packet.GetProperty("pc").GetInt32();
        if (club<=0 || string.IsNullOrEmpty(hwid) || hwid.Length>128 || pc!=config.NumericPcNumber ||
            (saved?.ServerKey!=null && (key!=saved.ServerKey || club!=saved.Club || hwid!=saved.Hwid)) ||
            !Signed(key,$"desk-v1|{challenge}|{device}|{pc}|{mac}|{club}|{hwid}",packet.GetProperty("signature").GetString()!))
            throw new InvalidDataException();
        return new DeskSnapshot(device,config.PcNumber,config.ServerUrl,mac,key,club,hwid,0);
    }

    internal static bool Accept(string key, string nonce, string address, string signature)
    {
        try { return Signed(key,$"find-v1|{nonce}|{address}",signature); }
        catch { return false; }
    }

    // The cashier must already be pinned via the configured connection. Never
    // replace DNS names, TLS endpoints, custom ports, or another network card.
    internal static async Task<string?> Find(DeskSnapshot saved, CancellationToken stop)
    {
        if (saved.ServerKey is not string key || !Uri.TryCreate(saved.Url,UriKind.Absolute,out var uri)
            || uri.Scheme!="ws" || uri.Port!=5000 || !IPAddress.TryParse(uri.Host,out var host) || !DeskBinding.Private(host))
            return null;
        try
        {
            var nic = NetworkInterface.GetAllNetworkInterfaces().FirstOrDefault(n=>n.OperationalStatus==OperationalStatus.Up &&
                BitConverter.ToString(n.GetPhysicalAddress().GetAddressBytes()).Replace('-',':')==saved.Mac);
            var local = nic?.GetIPProperties().UnicastAddresses.FirstOrDefault(a=>DeskBinding.Private(a.Address));
            if (local==null) return null;
            using var udp = new UdpClient(new IPEndPoint(local.Address,0)) { EnableBroadcast=true };
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(stop);
            limit.CancelAfter(1500);
            string nonce = Challenge();
            string id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();
            var query = Encoding.ASCII.GetBytes($"SOFTECH1|{id}|{nonce}|");
            await udp.SendAsync(query,new IPEndPoint(IPAddress.Broadcast,50517),limit.Token);
            for (int i=0;i<16;i++)
            {
                var reply = await udp.ReceiveAsync(limit.Token);
                var ip = reply.RemoteEndPoint.Address;
                if (reply.RemoteEndPoint.Port!=50517 || !DeskBinding.Private(ip) || ip.Equals(local.Address) ||
                    !ip.GetAddressBytes().Zip(local.Address.GetAddressBytes(),(a,b)=>a^b)
                        .Zip(local.IPv4Mask.GetAddressBytes(),(diff,mask)=>diff&mask).All(n=>n==0)) continue;
                if (Accept(key,nonce,ip.ToString(),Encoding.ASCII.GetString(reply.Buffer))) return $"ws://{ip}:5000/ws";
            }
        }
        catch (Exception ex) when (ex is SocketException or OperationCanceledException or NetworkInformationException or InvalidOperationException) { }
        return null;
    }
}
