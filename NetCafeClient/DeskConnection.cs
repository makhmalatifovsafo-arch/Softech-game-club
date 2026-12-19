using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace NetCafeClient;

public partial class WebSocketClientService
{
    private readonly string _device = DeskRecovery.DeviceId();
    private DeskSnapshot? _saved;
    private volatile bool _confirmed;
    private string? _issue;
    private string _challenge = "", _mac = "", _endpoint = "";
    private ConfigModel? _attempt;
    private long _nextDiscovery;
    private int _failed;
    private readonly SemaphoreSlim _retry = new(0,1);

    public string? DeskWarning => _issue switch {
        "CONFIG" => "Stol sozlanmagan. Super Admin orqali kassaga qayta ulang.",
        "CONFLICT" => "Stol raqami mos emas. Kassada PC va MAC manzilini tekshiring.",
        "UNTRUSTED" => "Kassa tasdiqlanmadi. Super Admin orqali qayta ulang.",
        "BACKUP_FAILED" => "Tiklash nusxasi saqlanmadi. Papka ruxsatini tekshiring.",
        _ => null
    };

    private void ReloadAfterEdit()
    {
        lock(KioskPolicy.ConfigLock)
        {
            _config = DeskRecovery.Load(GetConfigFilePath(),_device,out _saved,out _issue);
            _confirmed = false;
            _failed = 0;
            _nextDiscovery = 0;
        }
        ReconnectNow();
        try { _retry.Release(); } catch (SemaphoreFullException) { }
    }

    private async Task<string> ChooseEndpoint(ConfigModel config)
    {
        if (_failed>=2 && _saved is { ServerKey:not null } pin &&
            Environment.TickCount64>=_nextDiscovery && pin.Url==config.ServerUrl && pin.Name==config.PcNumber)
        {
            _nextDiscovery = Environment.TickCount64 + Random.Shared.Next(45000,65000);
            var candidate = await _discover(pin,_cts.Token);
            if (candidate!=null) return candidate;
        }
        return config.ServerUrl;
    }

    private void RefreshPolicyBackup()
    {
        lock (KioskPolicy.ConfigLock)
        {
            if (_saved is not { } saved || _attempt!=_config) return;
            try
            {
                var path=GetConfigFilePath();
                var policy=JsonNode.Parse(File.ReadAllText(path))!["kioskPolicy"]!;
                var next=saved with {Club=policy["clubId"]!.GetValue<long>(), Hwid=policy["hwid"]!.GetValue<string>(),
                    Revision=policy["revision"]!.GetValue<long>()};
                if (saved.Club>0 && (saved.Club!=next.Club || saved.Hwid!=next.Hwid)) return;
                DeskRecovery.Remember(path,next);
                _saved=next;
            }
            catch { _issue="BACKUP_FAILED"; }
        }
    }

    private void RejectDesk(string reason)
    {
        _issue = reason;
        _client?.Abort();
    }

    // Commit a new address only after a second, fresh proof on the actual socket.
    private void ConfirmDesk(JsonElement? receipt)
    {
        if (_confirmed || _attempt!=_config) return;
        var path = GetConfigFilePath();
        bool moved = _endpoint!=_config.ServerUrl;
        DeskSnapshot snapshot;
        try
        {
            if (receipt is JsonElement proof)
                snapshot = CashierDiscovery.Verify(proof,_challenge,_device,_config,_mac,_saved) with { Url=_endpoint };
            else
            {
                if (moved || _saved?.ServerKey!=null) { RejectDesk("UNTRUSTED"); return; }
                snapshot = new DeskSnapshot(_device,_config.PcNumber,_endpoint,_mac,null,0,null,0);
            }
        }
        catch { RejectDesk("UNTRUSTED"); return; }
        lock (KioskPolicy.ConfigLock)
        {
            if (_attempt!=_config) return;
            try
            {
                var original = File.ReadAllText(path);
                var obj = JsonNode.Parse(original)!.AsObject();
                var route = DeskRecovery.Parse(obj);
                if (route.PcNumber!=_config.PcNumber || route.ServerUrl!=_config.ServerUrl)
                { RejectDesk("CONFIG"); return; }
                if (obj["kioskPolicy"] is { } policy)
                {
                    if (receipt!=null && !DeskRecovery.Compatible(obj,snapshot))
                    { RejectDesk("UNTRUSTED"); return; }
                    snapshot = snapshot with { Club=policy["clubId"]!.GetValue<long>(),
                        Hwid=policy["hwid"]!.GetValue<string>(),Revision=policy["revision"]!.GetValue<long>() };
                }
                if (moved)
                {
                    if (_saved?.Mac!=_mac || _saved?.ServerKey==null || File.ReadAllText(path)!=original)
                    { RejectDesk("UNTRUSTED"); return; }
                    DeskRecovery.SetRoute(obj,route.PcNumber,_endpoint,route.HeartbeatIntervalSeconds);
                    KioskPolicy.WriteAtomic(path,obj,path+".previous");
                    if (!JsonNode.DeepEquals(obj,JsonNode.Parse(File.ReadAllText(path)))) throw new IOException();
                    _config.ServerUrl = _endpoint;
                    _issue = "IP_CHANGED";
                }
                else if (_issue!="RESTORED") _issue=null;
            }
            catch { RejectDesk("CONFIG"); return; }
            _saved = snapshot;
            try { DeskRecovery.Remember(path,snapshot); }
            catch { _issue = "BACKUP_FAILED"; }
            _confirmed = true;
            _failed = 0;
        }
        System.Windows.Application.Current?.Dispatcher.Invoke(()=>OnConnectionStatusChanged?.Invoke(true));
    }
}
