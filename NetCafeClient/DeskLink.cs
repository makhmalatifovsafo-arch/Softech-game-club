using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace NetCafeClient;

public enum DeskLink { Checking, Cable, Address, Network, Cashier, Sync, Settings, Ready }

// This only explains a failed connection. It never disables adapters or
// prevents a real cashier handshake (including Wi-Fi or a local server).
public static class DeskNetwork
{
    public static DeskLink Classify(bool wiredDown, bool linkUp, bool addressed)
        => addressed ? DeskLink.Cashier : linkUp ? DeskLink.Address :
           wiredDown ? DeskLink.Cable : DeskLink.Network;

    internal static DeskLink Inspect(string url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var host) && host.IsLoopback) return DeskLink.Cashier;
        bool down=false, up=false, addressed=false;
        try
        {
            foreach(var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                var wired=nic.NetworkInterfaceType is NetworkInterfaceType.Ethernet or NetworkInterfaceType.GigabitEthernet
                    or NetworkInterfaceType.FastEthernetFx or NetworkInterfaceType.FastEthernetT;
                if(!wired && nic.NetworkInterfaceType!=NetworkInterfaceType.Wireless80211) continue;
                var label=nic.Description;
                if(new[]{"Virtual","Hyper-V","VMware","TAP-Windows","Loopback","VPN","Wi-Fi Direct"}
                    .Any(s=>label.Contains(s,StringComparison.OrdinalIgnoreCase)))continue;
                if(nic.OperationalStatus!=OperationalStatus.Up)
                {
                    down |= wired && nic.OperationalStatus is OperationalStatus.Down or OperationalStatus.LowerLayerDown;
                    continue;
                }
                up=true;
                foreach(var entry in nic.GetIPProperties().UnicastAddresses)
                {
                    var ip=entry.Address;
                    if(System.Net.IPAddress.IsLoopback(ip))continue;
                    if(ip.AddressFamily==AddressFamily.InterNetwork)
                    {
                        var bytes=ip.GetAddressBytes();
                        if(bytes[0]!=0 && !(bytes[0]==169 && bytes[1]==254)) addressed=true;
                    }
                    else if(host?.HostNameType==UriHostNameType.IPv6 && !ip.IsIPv6LinkLocal)addressed=true;
                }
            }
            return Classify(down,up,addressed);
        }
        catch (Exception) { return DeskLink.Network; }
    }
}

public partial class WebSocketClientService
{
    private volatile bool _hasDeskConfig;
    private volatile bool _serverLock;
    internal bool ServerLocked => _serverLock;
    public bool IsLoginReady => IsConnected && _hasDeskConfig && !_serverLock;
    public event Action<DeskLink>? OnLinkChanged;

    public void RequestLinkCheck()
    {
        // Wake the existing backoff. Do not abort a handshake or an active session.
        if(IsConnected || _cts.IsCancellationRequested || PcNumber==0)return;
        try { _retry.Release(); } catch(SemaphoreFullException) { }
    }

    private async Task MonitorLink()
    {
        DeskLink? previous=null;
        var since=Environment.TickCount64;
        try
        {
            while(!_cts.IsCancellationRequested)
            {
                if(IsLoginReady || _serverLock)
                {
                    previous=null;
                    since=Environment.TickCount64;
                }
                else
                {
                    var link=IsConnected ? DeskLink.Sync :
                        PcNumber==0 || _issue is "CONFIG" or "CONFLICT" or "UNTRUSTED"
                        ? DeskLink.Settings : DeskNetwork.Inspect(ServerUrl);
                    if(link==DeskLink.Cashier && previous is DeskLink.Cable or DeskLink.Network or DeskLink.Address)
                    {
                        since=Environment.TickCount64;
                        RequestLinkCheck();
                    }
                    if(link==DeskLink.Cashier && Environment.TickCount64-since<2900)link=DeskLink.Checking;
                    if(link!=previous && !IsLoginReady && !_serverLock)
                    {
                        previous=link;
                        OnLinkChanged?.Invoke(link);
                    }
                }
                await Task.Delay(IsLoginReady ? 2500 : 1500,_cts.Token);
            }
        }
        catch(OperationCanceledException) when(_cts.IsCancellationRequested) { }
    }
}
