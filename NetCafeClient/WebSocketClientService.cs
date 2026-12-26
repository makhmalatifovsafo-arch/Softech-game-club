using System;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using NetCafeClient.Services;

namespace NetCafeClient;

// ============================================================
// Config Model (Case-insensitive, supports string "PC-01" & number 1)
// ============================================================
public class ConfigModel
{
    private string _pcNumberStr = "";

    [JsonPropertyName("serverUrl")]
    public string ServerUrl { get; set; } = "";

    [JsonPropertyName("pcNumber")]
    public object? RawPcNumber
    {
        get => _pcNumberStr;
        set => _pcNumberStr = NormalizePcNumber(value);
    }

    [JsonPropertyName("workstationName")]
    public string? WorkstationName
    {
        get => _pcNumberStr;
        set
        {
            if (!string.IsNullOrWhiteSpace(value))
                _pcNumberStr = NormalizePcNumber(value);
        }
    }

    [JsonIgnore]
    public string PcNumber => _pcNumberStr;

    [JsonPropertyName("heartbeatIntervalSeconds")]
    public int HeartbeatIntervalSeconds { get; set; } = 5;

    public static string NormalizePcNumber(object? val)
    {
        var name = val?.ToString()?.Trim() ?? "";
        return int.TryParse(name,out int n) ? $"PC-{n:D2}" : name;
    }

    [JsonIgnore]
    public int NumericPcNumber => DeskRecovery.Number(_pcNumberStr);
}

// ============================================================
// WebSocket Client Service  — "Temir Qulf" Communication Core
// ============================================================
public partial class WebSocketClientService
{
    private volatile ConfigModel _config;
    private          ClientWebSocket?        _client;
    private          CancellationTokenSource _cts = new();
    private readonly SemaphoreSlim _sendLock = new(1, 1);

    public event Action<string, string>? OnAdminMessage;
    public event Action<string>? OnBarStatus;

    // ---- Events ----
    public event Action?                                       OnLockScreen;
    public event Action<string, int, string, string, double?>? OnStartSession;       // sessionId, remainingSecs, tariffName, customerName, clientBalance?
    public event Action<int>?                                  OnUpdateTime;         // remainingSeconds
    public event Action<string>?                               OnStopSession;        // reason
    public event Action<string, string, double>?               OnSessionBarNotice;
    public event Action<bool>?                                 OnConnectionStatusChanged; // isConnected
    public event Action<string, double, int, string>?          OnMemberLoginSuccess; // sessionId, balance, remainingSecs, username
    public event Action<string>?                               OnMemberLoginFailed;  // error
    public event Action<double>?                               OnBalanceUpdate;      // balance
    public event Action<SessionInfo>?                          OnSessionInfo;
    public event Action<bool>? OnBookingState;
    private long _bookingStateAt;
    public bool CanSelfClose { get; private set; }
    public event Action<string>?                               OnPowerCommand;       // SHUTDOWN | REBOOT | LOCK | UNLOCK
    public event Action<long?, string?>?                       OnForceClientUpdate;
    private volatile bool _hasShellConfig;
    internal bool ShellConfirmed => _hasShellConfig && IsLoginReady;
    public event Action<GameMenuPolicy>? OnGameMenu;
    internal Func<string>? ShellState {get;set;}
    public event Action<string, double, string, string>?       OnPcConfigReceived;   // zoneName, pricePerHour, formattedRate, qrToken
    public event Action<string, string>?                       OnEmergencyLockdown;  // reason, message (SaaS Remote Kill-Switch)

    // ---- Properties ----
    public event Action<string>? OnHelpStatus;
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string,(int Pc,string Server,long Next)> _maintenanceEvents=new();
    public void ReportMaintenance()
    {
        var key=Guid.NewGuid().ToString("N");
        _maintenanceEvents[key]=(PcNumber,_config.ServerUrl,0);
        FlushMaintenance();
    }
    private void FlushMaintenance()
    {
        if(!IsConnected||_maintenanceEvents.IsEmpty)return;
        var now=Environment.TickCount64;
        foreach(var pair in _maintenanceEvents)
        {
            var pending=pair.Value;
            if(pending.Pc!=PcNumber||pending.Server!=_config.ServerUrl){_maintenanceEvents.TryRemove(pair.Key,out _);continue;}
            if(pending.Next>now||!_maintenanceEvents.TryUpdate(pair.Key,(pending.Pc,pending.Server,now+10000),pending))continue;
            _=SendRawAsync(new{type="MAINTENANCE_STARTED",payload=new{eventId=pair.Key,playerShell=ShellState?.Invoke()}});
        }
    }
    public bool   IsConnected     => _confirmed && _client?.State == WebSocketState.Open;
    public event Action<MemberSessionSummary>? OnMemberSessionEnded;
    private TaskCompletionSource<bool>? _logoutResponse;
    public event Action? OnDeviceLicenseRestored;
    private volatile bool _waitingForDeviceLicense;
    private volatile string? _activeSessionId;
    internal bool HasActiveSession => !string.IsNullOrEmpty(_activeSessionId);
    private long _lastSessionAuthority;
    private TaskCompletionSource<JsonElement>? _accountResponse;
    private string? _accountRequestId;
    public async Task<JsonElement> UpdateAccountAsync(string username, string? password, string currentPassword)
    {
        if (!CanSelfClose || !IsConnected || _accountResponse != null) throw new InvalidOperationException("Serverga ulangan faol mijoz seansi kerak.");
        var response = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _accountResponse = response;
        _accountRequestId = Guid.NewGuid().ToString("N");
        try
        {
            var payload = new System.Collections.Generic.Dictionary<string, object?> {
                ["requestId"] = _accountRequestId, ["sessionId"] = _activeSessionId,
                ["username"] = username, ["currentPassword"] = currentPassword
            };
            if (password != null) payload["password"] = password;
            if (!await SendRawAsync(new { type = "CLIENT_ACCOUNT_UPDATE", payload })) throw new InvalidOperationException("Server bilan aloqa uzildi.");
            return await response.Task.WaitAsync(TimeSpan.FromSeconds(12));
        }
        finally { _accountResponse = null; _accountRequestId = null; }
    }

    public int    PcNumber        => _config.NumericPcNumber;
    public string PcNumberString  => _config.PcNumber;
    public string WorkstationName => _config.PcNumber;
    public string ServerUrl       => _config.ServerUrl;

    private readonly Func<DeskSnapshot,CancellationToken,Task<string?>> _discover;

    public WebSocketClientService() : this(CashierDiscovery.Find) { }

    internal WebSocketClientService(Func<DeskSnapshot,CancellationToken,Task<string?>> discover)
    {
        _discover=discover;
        _config = DeskRecovery.Load(GetConfigFilePath(),_device,out _saved,out _issue);
    }

    public void UpdateConfig(string pcNumber, string serverUrl)
    {
        var next = new ConfigModel
        {
            RawPcNumber = pcNumber,
            ServerUrl = Softech.Networking.ServerAddress.Normalize(serverUrl),
            HeartbeatIntervalSeconds = _config.HeartbeatIntervalSeconds
        };
        if (next.NumericPcNumber==0 || !SaveConfigFile(next))
            throw new ArgumentException("Sozlamalar saqlanmadi. config.json fayli va yozish ruxsatini tekshiring.");
        ReloadAfterEdit();
    }

    public void UpdateConfig(int pcNumber, string serverUrl, string? workstationName = null)
        => UpdateConfig(workstationName ?? $"PC-{pcNumber:D2}", serverUrl);

    internal void Rebind(DeskBinding binding)
    {
        binding.Save(GetConfigFilePath());
        ReloadAfterEdit();
    }

    public void ReconnectNow()
    {
        try
        {
            _client?.Abort();
            _client?.Dispose();
        }
        catch { }
    }

    private static string GetConfigFilePath()
    {
        // STRICT REQUIREMENT: AppContext.BaseDirectory instead of Directory.GetCurrentDirectory()
        return Softech.Security.PlayerShell.ConfigPath(AppContext.BaseDirectory);
    }

    private long _handshakeDeadline;
    private readonly KioskPolicy _kiosk = new();
    public event Action? OnKioskPasswordChanged;

    private static bool SaveConfigFile(ConfigModel config)
    {
        lock (KioskPolicy.ConfigLock)
        try
        {
            string path = GetConfigFilePath();
            var payload = File.Exists(path)
                ? System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path)) as System.Text.Json.Nodes.JsonObject
                : null;
            payload ??= new System.Text.Json.Nodes.JsonObject();
            DeskRecovery.SetRoute(payload,config.PcNumber,config.ServerUrl,config.HeartbeatIntervalSeconds);
            var saved = DeskRecovery.Read(path,DeskRecovery.DeviceId());
            if (saved==null || saved.Name!=config.PcNumber || saved.Url!=config.ServerUrl)
                DeskRecovery.Retire(path);
            KioskPolicy.WriteAtomic(path,payload);
            return System.Text.Json.Nodes.JsonNode.DeepEquals(payload,System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path)));
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"[Config] Saqlashda xato: {ex.Message}");
            return false;
        }
    }

    private static string ReadSessionId(JsonElement data)
    {
        if (!data.TryGetProperty("sessionId", out var value)) return "";
        return value.ValueKind == JsonValueKind.Number ? value.GetInt64().ToString() : (value.GetString() ?? "");
    }

    private static long ReadSessionAuthority(JsonElement data)
    {
        if (data.TryGetProperty("authoritativeAt", out var direct) && direct.ValueKind == JsonValueKind.Number && direct.TryGetInt64(out long value))
            return value;
        if (data.TryGetProperty("sessionInfo", out var info) && info.ValueKind == JsonValueKind.Object &&
            info.TryGetProperty("asOf", out var asOf) && asOf.ValueKind == JsonValueKind.Number && asOf.TryGetInt64(out value))
            return value;
        return 0;
    }

    // -----------------------------------------------------------------------
    // Public API
    // -----------------------------------------------------------------------

    public void Start()
    {
        if(OnLinkChanged!=null) _ = Task.Run(MonitorLink);
        _ = Task.Run(ConnectionLoop);
    }

    public void Stop()
    {
        try { _cts.Cancel(); } catch { /* ignore */ }
    }

    // -----------------------------------------------------------------------
    // Config Loader (AppContext.BaseDirectory)
    // -----------------------------------------------------------------------

    private async Task ConnectionLoop()
    {
        int retryDelay = 2000;

        while (!_cts.IsCancellationRequested)
        {
            try
            {
                _attempt = _config;
                if (_attempt.NumericPcNumber==0)
                {
                    if (!await _retry.WaitAsync(TimeSpan.FromSeconds(15),_cts.Token))
                    {
                        lock (KioskPolicy.ConfigLock)
                        {
                            if (_attempt==_config)
                                _config=DeskRecovery.Load(GetConfigFilePath(),_device,out _saved,out _issue);
                        }
                    }
                    continue;
                }
                _endpoint = await ChooseEndpoint(_attempt);
                if (_attempt!=_config || _cts.IsCancellationRequested) continue;
                _client = new ClientWebSocket();
                if (_endpoint!=_config.ServerUrl) _client.Options.Proxy = null;
                _client.Options.KeepAliveInterval = TimeSpan.FromSeconds(15);

                using (var connect = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token))
                {
                    connect.CancelAfter(TimeSpan.FromSeconds(7));
                    await _client.ConnectAsync(new Uri(_endpoint), connect.Token);
                }
                _bookingStateAt = 0;
                _handshakeDeadline = Environment.TickCount64 + 12000;

                if (_attempt!=_config) continue;
                await SendHandshakeAsync();

                using var heartbeatCts = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
                var heartbeatTask = HeartbeatLoop(heartbeatCts.Token);
                try { await ReceiveLoopAsync(); }
                finally
                {
                    heartbeatCts.Cancel();
                    _client?.Abort();
                    await heartbeatTask;
                }
            }
            catch (OperationCanceledException) when (_cts.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine($"[WS] Xato: {ex.Message}");
            }
            finally
            {
                if (_confirmed) { retryDelay=2000; _failed=0; }
                else _failed++;
                _confirmed=false;
                _hasDeskConfig=false;
                _hasShellConfig=false;
                _serverLock=false;
                System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                {
                    OnConnectionStatusChanged?.Invoke(false);
                });
                _client?.Dispose();
                _client = null;
            }

            try
            {
                await _retry.WaitAsync(retryDelay, _cts.Token);
                retryDelay = Math.Min(retryDelay * 2, 15000);
            }
            catch (OperationCanceledException) { break; }
        }
    }

    // -----------------------------------------------------------------------
    // Handshake (Contract: CLIENT_HELLO)
    // -----------------------------------------------------------------------

    private async Task SendHandshakeAsync()
    {
        var (localIp, mac) = GetLanIdentity(new Uri(_endpoint));
        _challenge = CashierDiscovery.Challenge();
        _mac = mac;
        var update = AutoUpdateService.Instance.GetReport();
        var helloMsg = new
        {
            type = "CLIENT_HELLO",
            @event = "CLIENT_HANDSHAKE",
            pcNumber = _config.PcNumber,
            mac = mac,
            clientVersion = typeof(WebSocketClientService).Assembly.GetName().Version?.ToString(3) ?? "1.0.0",
            ip = localIp,
            payload = new
            {
                pcNumber = _config.PcNumber,
                deviceId = _device,
                deskChallenge = _challenge,
                deskIssue = _issue,
                kioskKey = _kiosk.ChannelKey,
                bookingScreenVersion = 1,
                sessionSyncVersion = 1,
                playerShell = ShellState?.Invoke(),
                activeSessionId = _activeSessionId,
                deviceLicensePending = _waitingForDeviceLicense,
                ipAddress = localIp,
                mac = mac,
                macAddress = mac,
                clientVersion = "1.0.0",
                agentVersion = typeof(WebSocketClientService).Assembly.GetName().Version?.ToString(3) ?? "1.0.0",
                osInfo = Environment.OSVersion.VersionString,
                updateStatus = update.Status,
                updateTargetVersion = update.TargetVersion,
                updateCommandId = update.CommandId,
                updateError = update.Error,
                updateReceiptId = update.ReceiptId,
                updateUpdatedAt = update.UpdatedAt
            },
            timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        };

        await SendRawAsync(helloMsg);
    }

    // -----------------------------------------------------------------------
    // Heartbeat Loop (5s interval)
    // -----------------------------------------------------------------------

    private async Task HeartbeatLoop(CancellationToken cancellationToken)
    {
        while (_client != null && _client.State == WebSocketState.Open && !_cts.IsCancellationRequested)
        {
            try
            {
                var update = AutoUpdateService.Instance.GetReport();
                var hb = new
                {
                    type = "HEARTBEAT_PING",
                    @event = "HEARTBEAT_PING",
                    pcNumber = _config.PcNumber,
                    payload = new
                    {
                        pcNumber = _config.PcNumber,
                        sessionSyncVersion = 1,
                        playerShell = ShellState?.Invoke(),
                        activeSessionId = _activeSessionId,
                        deviceLicensePending = _waitingForDeviceLicense,
                        deskIssue = _issue=="BACKUP_FAILED" ? _issue : null,
                        uptimeSeconds = Environment.TickCount64 / 1000,
                        agentVersion = update.CurrentVersion,
                        updateStatus = update.Status,
                        updateTargetVersion = update.TargetVersion,
                        updateCommandId = update.CommandId,
                        updateError = update.Error,
                        updateReceiptId = update.ReceiptId,
                        updateUpdatedAt = update.UpdatedAt
                    },
                    timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                };

                await SendRawAsync(hb);
                FlushMaintenance();
                await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(_config.HeartbeatIntervalSeconds, 1, 5)), cancellationToken);
            }
            catch { break; }
        }
    }

    // -----------------------------------------------------------------------
    // Receive Loop
    // -----------------------------------------------------------------------

    private async Task ReceiveLoopAsync()
    {
        var buffer     = new byte[16384];
        var msgBuilder = new StringBuilder();

        while (_client != null && _client.State == WebSocketState.Open && !_cts.IsCancellationRequested)
        {
            try
            {
                // The server responds to each 5s heartbeat with BOOKING_STATE.
                // Reconnect a silent LAN socket without waiting for TCP to time out.
                using var receive = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
                receive.CancelAfter(TimeSpan.FromSeconds(_confirmed ? 18 : 10));
                WebSocketReceiveResult result;
                msgBuilder.Clear();

                do
                {
                    result = await _client.ReceiveAsync(new ArraySegment<byte>(buffer), receive.Token);
                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        if (result.CloseStatusDescription=="Desk identity conflict") _issue="CONFLICT";
                        return;
                    }
                    msgBuilder.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                }
                while (!result.EndOfMessage);

                if ((!_confirmed || (!_hasDeskConfig && !_serverLock && !HasActiveSession)) &&
                    Environment.TickCount64>=_handshakeDeadline) return;
                ProcessServerMessage(msgBuilder.ToString());
            }
            catch (OperationCanceledException) { return; }
            catch { return; }
        }
    }

    // -----------------------------------------------------------------------
    // Message Processor (BUG 1, BUG 2, BUG 3)
    // -----------------------------------------------------------------------

    private void ProcessServerMessage(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            // Extract message type (supports "type" or "event")
            string eventName = "";
            if (root.TryGetProperty("type", out var typeProp))
                eventName = typeProp.GetString() ?? "";
            else if (root.TryGetProperty("event", out var evtProp))
                eventName = evtProp.GetString() ?? "";

            if (string.IsNullOrEmpty(eventName)) return;

            // Support nested payload or flat root
            JsonElement data = root.TryGetProperty("payload", out var p) && p.ValueKind == JsonValueKind.Object ? p : root;

            if (_attempt!=_config) return;
            if (!_confirmed && eventName=="DESK_READY") { ConfirmDesk(data); return; }
            if (!_confirmed && eventName=="BOOKING_STATE" && data.TryGetProperty("pcNumber",out var number))
            {
                if (!number.TryGetInt32(out int desk) || desk!=PcNumber) { RejectDesk("CONFLICT"); return; }
                ConfirmDesk(null); // Older cashiers send an explicit, numbered booking state.
                if (!_confirmed) return;
            }
            if (!_confirmed && (_saved?.ServerKey!=null || _endpoint!=_config.ServerUrl) &&
                eventName!="EMERGENCY_LOCKDOWN") return;
            if (!_confirmed && eventName=="HANDSHAKE_ACK" && data.TryGetProperty("pcNumber",out var name)
                && DeskRecovery.Number(name.ToString())==PcNumber) ConfirmDesk(null);
            if (!_confirmed && eventName.ToUpperInvariant() is "START_SESSION" or "UNLOCK_SCREEN" or "POWER_COMMAND" or "UPDATE_TIME") return;
            var command=eventName.ToUpperInvariant();
            switch (command)
            {
                case "KIOSK_POLICY":
                {
                    var ack = _kiosk.Receive(data, GetConfigFilePath(), () =>
                    {
                        RefreshPolicyBackup();
                        OnKioskPasswordChanged?.Invoke();
                    });
                    if (ack != null) _ = SendRawAsync(new { type = "KIOSK_SAVED", payload = ack });
                    break;
                }
                case "BOOKING_STATE":
                    if (data.TryGetProperty("pcNumber", out var bp) && bp.TryGetInt32(out int bookingPc) && bookingPc == PcNumber &&
                        data.TryGetProperty("serverNow", out var bt) && bt.TryGetInt64(out long bookingAt) && bookingAt > _bookingStateAt &&
                        data.TryGetProperty("reserved", out var br) && (br.ValueKind == JsonValueKind.True || br.ValueKind == JsonValueKind.False))
                    {
                        _bookingStateAt = bookingAt;
                        OnBookingState?.Invoke(br.GetBoolean());
                    }
                    break;
                case "SEND_MESSAGE": {
                    var text = data.TryGetProperty("message", out var messageText) ? messageText.GetString() : null;
                    var id = data.TryGetProperty("messageId", out var messageId) ? messageId.GetString() : null;
                    var title = data.TryGetProperty("title", out var messageTitle) ? messageTitle.GetString() : "Softech";
                    if (!string.IsNullOrWhiteSpace(text) && text.Length <= 2000 && OnAdminMessage != null) {
                        OnAdminMessage.Invoke(title ?? "Softech", text);
                        if (!string.IsNullOrEmpty(id)) _ = SendRawAsync(new {type="MESSAGE_DISPLAYED", payload=new {messageId=id}});
                    }
                    break;
                }
                case "HELP_STATUS":
                    if(_confirmed && data.TryGetProperty("state",out var help))
                        OnHelpStatus?.Invoke(help.GetString()??"");
                    break;
                case "MAINTENANCE_RECORDED":
                    if(data.TryGetProperty("eventId",out var acceptedMaintenance)&&acceptedMaintenance.GetString() is string eventKey)
                        _maintenanceEvents.TryRemove(eventKey,out _);
                    break;
                case "BAR_ORDER_RECEIVED":
                    if (data.TryGetProperty("requestId",out var ackId)&&ackId.GetString()==_barRetryId)
                        _barOrderResponse?.TrySetResult(true);
                    break;
                case "BAR_ORDER_CONFIRMED":
                case "BAR_ORDER_PROGRESS":
                case "BAR_ORDER_REJECTED":
                {
                    if(!data.TryGetProperty("orderId",out var orderId))
                    {
                        if(data.TryGetProperty("requestId",out var errorId)&&errorId.GetString()==_barRetryId)
                            _barOrderResponse?.TrySetException(new InvalidOperationException(data.TryGetProperty("reason",out var error)?error.GetString():"Buyurtma rad etildi."));
                        break;
                    }
                    string sid=ReadSessionId(data);
                    if(string.IsNullOrEmpty(sid)||sid!=_activeSessionId||!data.TryGetProperty("message",out var statusText))break;
                    var total=data.TryGetProperty("total",out var sum)&&sum.TryGetDouble(out var value)?$" · {value:N0} so‘m":"";
                    string status=$"Bar #{orderId}{total}  —  {statusText.GetString()}";
                    System.Windows.Application.Current?.Dispatcher.InvokeAsync(()=>{
                        if(sid==_activeSessionId)OnBarStatus?.Invoke(status);
                    });
                    break;
                }
                // ---- SaaS Remote Kill-Switch & Anti-Piracy Lockdown ----
                case "SUPER_ADMIN_LOCKDOWN":
                case "EMERGENCY_LOCKDOWN":
                case "LOCK_WORKSTATION":
                case "LOCKED_BY_ADMIN":
                case "FORCE_CLIENT_LOCKDOWN":
                {
                    string reason = data.TryGetProperty("reason", out var r) ? (r.GetString() ?? "PAYMENT_OVERDUE") : "PAYMENT_OVERDUE";
                    string contactPhone = data.TryGetProperty("contactPhone", out var cp) ? (cp.GetString() ?? "+998 95 222 06 44, +998 99 563 45 16") : "+998 95 222 06 44, +998 99 563 45 16";
                    string msg = data.TryGetProperty("message", out var m) 
                        ? (m.GetString() ?? $"DIQQAT: Dastur litsenziyasi to'xtatildi. Qayta faollashtirish uchun ta'minotchi bilan bog'laning: {contactPhone}") 
                        : $"DIQQAT: Dastur litsenziyasi to'xtatildi. Qayta faollashtirish uchun ta'minotchi bilan bog'laning: {contactPhone}";

                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        _serverLock = true;
                        _waitingForDeviceLicense = eventName == "EMERGENCY_LOCKDOWN" &&
                            reason is "HWID_MISMATCH" or "DEVICE_CHECK" or "LICENSE_RECOVERY";
                        OnEmergencyLockdown?.Invoke(reason, msg);
                    });
                    break;
                }

                // ---- Ekran Qulflash ----
                case "DEVICE_LICENSE_READY":
                {
                    // Return only to the kiosk login. Desktop access still requires START_SESSION.
                    if (_confirmed && _waitingForDeviceLicense && string.IsNullOrEmpty(_activeSessionId) &&
                        data.TryGetProperty("pcNumber", out var readyPc) && readyPc.TryGetInt32(out int deskNo) &&
                        deskNo == PcNumber && data.TryGetProperty("idle", out var idle) && idle.ValueKind == JsonValueKind.True)
                    {
                        _waitingForDeviceLicense = false;
                        _serverLock = false;
                        System.Windows.Application.Current?.Dispatcher.Invoke(() => OnDeviceLicenseRestored?.Invoke());
                    }
                    break;
                }
                case "CLIENT_ACCOUNT_RESULT":
                    if (data.TryGetProperty("requestId", out var accountRequest) && accountRequest.GetString() == _accountRequestId)
                        _accountResponse?.TrySetResult(data.Clone());
                    break;
                case "LOCK_SCREEN":
                case "LOCK":
                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        OnLockScreen?.Invoke();
                    });
                    break;

                // ---- BUG 2: Seans Boshlash ----
                case "START_SESSION":
                {
                    string sessionId = "";
                    if (data.TryGetProperty("sessionId", out var s))
                    {
                        sessionId = s.ValueKind == JsonValueKind.Number ? s.GetInt64().ToString() : (s.GetString() ?? "");
                    }

                    int remaining = 0;
                    if (data.TryGetProperty("remainingSeconds", out var r) && r.ValueKind == JsonValueKind.Number)
                    {
                        remaining = r.GetInt32();
                    }
                    else if (data.TryGetProperty("durationMinutes", out var dm) && dm.ValueKind == JsonValueKind.Number)
                    {
                        remaining = dm.GetInt32() * 60;
                    }

                    string tariff = "Standart";
                    if (data.TryGetProperty("tariffName", out var t)) tariff = t.GetString() ?? "Standart";
                    else if (data.TryGetProperty("zoneName", out var zn)) tariff = zn.GetString() ?? "Standart";

                    string customer = data.TryGetProperty("customerName", out var c) ? (c.GetString() ?? "Mijoz") : "Mijoz";
                    double? clientBal = data.TryGetProperty("clientBalance", out var cb) && cb.ValueKind == JsonValueKind.Number ? cb.GetDouble() : null;
                    long authority = ReadSessionAuthority(data);

                    // UI transition strictly inside Dispatcher.Invoke
                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        if (authority > 0 && authority < _lastSessionAuthority) return;
                        if (remaining == 0)
                        {
                            if (string.IsNullOrEmpty(_activeSessionId) || _activeSessionId == sessionId)
                            {
                                _activeSessionId = null;
                                _lastSessionAuthority = 0;
                                CanSelfClose = false;
                                OnStopSession?.Invoke("TIME_EXPIRED");
                            }
                            return;
                        }
                        _activeSessionId = sessionId;
                        _serverLock = false;
                        _waitingForDeviceLicense = false;
                        _lastSessionAuthority = authority;
                        CanSelfClose = data.TryGetProperty("canSelfClose", out var selfClose) && selfClose.ValueKind == JsonValueKind.True && remaining >= 0;
                        OnStartSession?.Invoke(sessionId, remaining, tariff, customer, clientBal);
                        if (SessionInfo.Parse(data) is { } info && info.SessionId == sessionId) OnSessionInfo?.Invoke(info);
                    });
                    break;
                }

                // ---- Member Login Muvaffaqiyatli ----
                case "MEMBER_LOGIN_SUCCESS":
                case "CLIENT_LOGIN_SUCCESS":
                {
                    string sessionId = "";
                    if (data.TryGetProperty("sessionId", out var s))
                        sessionId = s.ValueKind == JsonValueKind.Number ? s.GetInt64().ToString() : (s.GetString() ?? "");

                    string username = data.TryGetProperty("username", out var u) ? (u.GetString() ?? "") : "";
                    double balance = data.TryGetProperty("balance", out var b) && b.ValueKind == JsonValueKind.Number ? b.GetDouble() : 0.0;
                    int remaining = 0;
                    if (data.TryGetProperty("remainingSeconds", out var r) && r.ValueKind == JsonValueKind.Number)
                        remaining = r.GetInt32();
                    else if (data.TryGetProperty("totalMinutes", out var tm) && tm.ValueKind == JsonValueKind.Number)
                        remaining = tm.GetInt32() * 60;

                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        _activeSessionId = sessionId;
                        _serverLock = false;
                        _waitingForDeviceLicense = false;
                        _lastSessionAuthority = ReadSessionAuthority(data);
                        CanSelfClose = data.TryGetProperty("canSelfClose", out var selfClose) && selfClose.ValueKind == JsonValueKind.True;
                        OnMemberLoginSuccess?.Invoke(sessionId, balance, remaining, username);
                        if (SessionInfo.Parse(data) is { } info && info.SessionId == sessionId) OnSessionInfo?.Invoke(info);
                    });
                    break;
                }

                // ---- Member Login Muvaffaqiyatsiz ----
                case "MEMBER_LOGIN_FAILED":
                case "CLIENT_LOGIN_FAILED":
                {
                    string error = data.TryGetProperty("error", out var err) ? (err.GetString() ?? "Kirishda xatolik yuz berdi") : "Kirishda xatolik yuz berdi";
                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        OnMemberLoginFailed?.Invoke(error);
                    });
                    break;
                }

                // ---- Balans Yangilanishi ----
                case "CLIENT_BALANCE_UPDATE":
                {
                    if(data.TryGetProperty("sessionId",out _)&&ReadSessionId(data)!=_activeSessionId)break;
                    if ((data.TryGetProperty("currentBalance", out var b) || data.TryGetProperty("balance", out b)) && b.ValueKind == JsonValueKind.Number)
                    {
                        double bal = b.GetDouble();
                        System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                        {
                            OnBalanceUpdate?.Invoke(bal);
                        });
                    }
                    break;
                }

                // ---- Vaqt Yangilanishi ----
                case "UPDATE_REMAINING_TIME":
                case "UPDATE_TIME":
                {
                    if (data.TryGetProperty("remainingSeconds", out var r) && r.ValueKind == JsonValueKind.Number)
                    {
                        int secs = r.GetInt32();
                        string updateSessionId = ReadSessionId(data);
                        long authority = ReadSessionAuthority(data);
                        System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                        {
                            if (!string.IsNullOrEmpty(updateSessionId) && updateSessionId != _activeSessionId) return;
                            if (authority > 0 && authority < _lastSessionAuthority) return;
                            if (authority > 0) _lastSessionAuthority = authority;
                            OnUpdateTime?.Invoke(secs);
                        });
                    }
                    break;
                }

                case "SESSION_INFO":
                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        if (SessionInfo.Parse(data) is { } info && info.SessionId == _activeSessionId)
                        {
                            CanSelfClose = info.CanSelfClose && !info.IsPostpaid;
                            OnSessionInfo?.Invoke(info);
                        }
                    });
                    break;
                case "CLIENT_LOGOUT_REJECTED":
                    _logoutResponse?.TrySetResult(false);
                    break;
                // ---- Seans Tugash ----
                case "STOP_SESSION":
                {
                    string reason = data.TryGetProperty("reason", out var r) ? (r.GetString() ?? "Tugadi") : "Tugadi";
                    string stoppedSessionId = ReadSessionId(data);
                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        if (!string.IsNullOrEmpty(stoppedSessionId) && !string.IsNullOrEmpty(_activeSessionId) && stoppedSessionId != _activeSessionId) return;
                        OnStopSession?.Invoke(reason);
                        _activeSessionId = null;
                        _lastSessionAuthority = 0;
                        CanSelfClose = false;
                        _logoutResponse?.TrySetResult(true);
                        if (data.TryGetProperty("amountToCollect", out var collected) && collected.TryGetDouble(out var due) && double.IsFinite(due) && due >= 0)
                        {
                            double refund = data.TryGetProperty("refundAmount", out var refundValue) && refundValue.TryGetDouble(out var refundNumber) ? refundNumber : 0;
                            string settlementText = refund > 0 ? $"Sizga qaytariladi: {refund:N0} so'm" : $"Qo'shimcha to'lov: {due:N0} so'm";
                            if (data.TryGetProperty("checkoutMessage", out var checkoutMessage) && checkoutMessage.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(checkoutMessage.GetString()))
                                settlementText = checkoutMessage.GetString()!;
                            if (data.TryGetProperty("balanceRefund", out var walletRefund) && walletRefund.ValueKind == JsonValueKind.Number && walletRefund.TryGetDouble(out var walletAmount) && double.IsFinite(walletAmount) && walletAmount > 0)
                                settlementText += $"\nMijoz balansiga qaytdi: {walletAmount:N0} so'm";
                            OnSessionBarNotice?.Invoke(stoppedSessionId, settlementText, refund > 0 ? refund : due);
                        }
                        if (data.TryGetProperty("memberSummary", out var summaryValue) && MemberSessionSummary.Parse(summaryValue) is { } summary)
                            OnMemberSessionEnded?.Invoke(summary);
                        if (data.TryGetProperty("barNotice", out var notice) && notice.ValueKind == JsonValueKind.Object &&
                            notice.TryGetProperty("barDebt", out var debt) && debt.ValueKind == JsonValueKind.Number && debt.TryGetDouble(out var amount) && double.IsFinite(amount) && amount > 0 &&
                            notice.TryGetProperty("sessionId", out var session) && session.ValueKind == JsonValueKind.String &&
                            notice.TryGetProperty("message", out var message) && message.ValueKind == JsonValueKind.String)
                            OnSessionBarNotice?.Invoke(session.GetString()!, message.GetString()!, amount);
                    });
                    break;
                }

                // ---- Masofaviy Buyruqlar ----
                case "REMOTE_COMMAND":
                case "POWER_COMMAND":
                {
                    string cmd = "";
                    if      (data.TryGetProperty("command", out var c)) cmd = c.GetString() ?? "";
                    else if (data.TryGetProperty("action",  out var a)) cmd = a.GetString() ?? "";

                    if (!string.IsNullOrEmpty(cmd))
                    {
                        System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                        {
                            OnPowerCommand?.Invoke(cmd.ToUpperInvariant());
                        });
                    }
                    break;
                }

                case "FORCE_CLIENT_UPDATE":
                {
                    long? commandId = data.TryGetProperty("commandId", out var id) && id.TryGetInt64(out var parsedId) ? parsedId : null;
                    string? targetVersion = data.TryGetProperty("targetVersion", out var version) && version.ValueKind == JsonValueKind.String ? version.GetString() : null;
                    System.Windows.Application.Current?.Dispatcher.Invoke(() => OnForceClientUpdate?.Invoke(commandId, targetVersion));
                    break;
                }

                case "CONFIG_UPDATE":
                case "PC_CONFIG":
                case "ZONE_INFO_UPDATE":
                case "HANDSHAKE_ACK":
                {
                    if(!_confirmed)return;
                    if(data.TryGetProperty("pcNumber",out var deskName))
                    {
                        // Cashiers may use a custom display name instead of PC-05.
                        var label=deskName.ToString().Trim();
                        if(System.Text.RegularExpressions.Regex.IsMatch(label,@"^(?:PC[- ]?)?[0-9]+$", System.Text.RegularExpressions.RegexOptions.IgnoreCase)
                            && DeskRecovery.Number(label)!=PcNumber)return;
                    }
                    if(data.TryGetProperty("zoneName",out var zn) && zn.ValueKind==JsonValueKind.String &&
                        !string.IsNullOrWhiteSpace(zn.GetString()) && data.TryGetProperty("pricePerHour",out var rate) &&
                        rate.ValueKind==JsonValueKind.Number && rate.TryGetDouble(out var price) && double.IsFinite(price) && price>=0)
                    {
                        var zone=zn.GetString()!;
                        var formatted=data.TryGetProperty("rateFormatted",out var rf) && rf.ValueKind==JsonValueKind.String && !string.IsNullOrWhiteSpace(rf.GetString())
                            ? rf.GetString()! : $"{price:N0} UZS / soat".Replace(",", " ");
                        var qr=data.TryGetProperty("qrToken",out var qt) && qt.ValueKind==JsonValueKind.String ? qt.GetString()! : "";
                        System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                        {
                            if(_attempt!=_config || !IsConnected)return;
                            if(command=="CONFIG_UPDATE"||command=="HANDSHAKE_ACK"){
                                var menu=GameMenuPolicy.Read(data);
                                _hasShellConfig=menu.Confirmed;
                                OnGameMenu?.Invoke(menu);
                            }
                            _hasDeskConfig=!PlayerDesktop.Enrolled||_hasShellConfig;
                            OnPcConfigReceived?.Invoke(zone,price,formatted,qr);
                        });
                    }
                    if(command!="HANDSHAKE_ACK")break;

                    if (data.TryGetProperty("activeSession", out var act) && act.ValueKind == JsonValueKind.Object)
                    {
                        string sId = "";
                        if (act.TryGetProperty("sessionId", out var asId))
                            sId = asId.ValueKind == JsonValueKind.Number ? asId.GetInt64().ToString() : (asId.GetString() ?? "");

                        int rem = act.TryGetProperty("remainingSeconds", out var ar) && ar.ValueKind == JsonValueKind.Number ? ar.GetInt32() : 0;
                        string tr = act.TryGetProperty("tariffName", out var at) ? (at.GetString() ?? "Faol Seans") : "Faol Seans";
                        string cust = act.TryGetProperty("customerName", out var acn) ? (acn.GetString() ?? "Mehmon") : "Mehmon";
                        double? bal = act.TryGetProperty("balance", out var abl) && abl.ValueKind == JsonValueKind.Number ? abl.GetDouble() : null;

                        System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                        {
                            _activeSessionId = sId;
                            _serverLock = false;
                            _waitingForDeviceLicense = false;
                            OnStartSession?.Invoke(sId, rem, tr, cust, bal);
                        });
                    }
                    break;
                }
            }
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"[WS] ProcessMessage xato: {ex.Message}");
        }
    }

    // -----------------------------------------------------------------------
    // Outgoing Messages
    // -----------------------------------------------------------------------

    public async Task SendMemberLoginAsync(string username, string password, int durationMinutes)
    {
        if(!IsLoginReady)return;
        var msg = new
        {
            type = "CLIENT_MEMBER_LOGIN",
            @event = "CLIENT_MEMBER_LOGIN",
            pcNumber = _config.PcNumber,
            username,
            password,
            durationMinutes,
            payload = new { pcNumber = _config.PcNumber, username, password, durationMinutes },
            timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        };
        await SendRawAsync(msg);
    }

    public async Task<bool> SendLogoutAsync()
    {
        if (!CanSelfClose || !IsConnected || _logoutResponse != null) return false;
        var response = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        _logoutResponse = response;
        var msg = new
        {
            type = "CLIENT_MEMBER_LOGOUT",
            @event = "CLIENT_MEMBER_LOGOUT",
            pcNumber = _config.PcNumber,
            payload = new { pcNumber = _config.PcNumber, sessionId = _activeSessionId },
            timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        };
        try
        {
            if (!await SendRawAsync(msg)) return false;
            return await response.Task.WaitAsync(TimeSpan.FromSeconds(10));
        }
        catch (TimeoutException) { return false; }
        finally { _logoutResponse = null; }
    }

    public async Task SendQrRefreshRequestAsync()
    {
        if(!IsLoginReady)return;
        var msg = new
        {
            type = "CLIENT_QR_REFRESH",
            @event = "CLIENT_QR_REFRESH",
            pcNumber = _config.PcNumber,
            payload = new { pcNumber = _config.PcNumber },
            timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        };
        await SendRawAsync(msg);
    }

    private TaskCompletionSource<bool>? _barOrderResponse;
    private string? _barRetryId;
    private string? _barRetryBody;
    public string ServerHttpUrl
    {
        get { var uri = new UriBuilder(_config.ServerUrl); uri.Scheme = uri.Scheme == "wss" ? "https" : "http"; uri.Path = "/"; return uri.Uri.ToString().TrimEnd('/'); }
    }

    public async Task SendBarOrderAsync(string pcNumber, object items, double totalAmount, string paymentMethod = "ON_PC_SESSION", string? note = null)
    {
        string pType = string.IsNullOrWhiteSpace(paymentMethod) ? "ON_PC_SESSION" : paymentMethod;
        if (_barOrderResponse != null) throw new InvalidOperationException("Oldingi buyurtma javobi kutilmoqda.");
        var sessionId=_activeSessionId;
        if(!IsConnected||string.IsNullOrWhiteSpace(sessionId))throw new InvalidOperationException("Faol seans yoki kassa aloqasi yo‘q.");
        var fingerprint = JsonSerializer.Serialize(new { sessionId,items, totalAmount, pType, note });
        if (_barRetryId == null || _barRetryBody != fingerprint) _barRetryId = Guid.NewGuid().ToString();
        _barRetryBody = fingerprint;
        var requestId = _barRetryId;
        var msg = new
        {
            requestId,
            type = "CLIENT_BAR_ORDER",
            @event = "CLIENT_BAR_ORDER",
            pcNumber = _config.PcNumber,
            workstationName = _config.PcNumber,
            items,
            totalAmount,
            paymentType = pType,
            paymentMethod = pType,
            note,
            payload = new
            {
                requestId,
                sessionId,
                pcNumber = _config.PcNumber,
                workstationName = _config.PcNumber,
                items,
                totalAmount,
                paymentType = pType,
                paymentMethod = pType,
                note
            },
            timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        };
        var completion = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        _barOrderResponse = completion;
        try
        {
            if(!await SendRawAsync(msg))throw new InvalidOperationException("Kassa bilan aloqa yo‘q.");
            await completion.Task.WaitAsync(TimeSpan.FromSeconds(10));
            _barRetryId = null; _barRetryBody = null;
        }
        catch(TimeoutException){throw new InvalidOperationException("Javob kelmadi. Qayta yuborishdan oldin kassirdan tekshiring.");}
        finally { _barOrderResponse = null; }
    }

    public async Task<bool> SendRawAsync(object data)
    {
        var socket = _client;
        if (socket == null || socket.State != WebSocketState.Open) return false;
        bool acquired = false;

        try
        {
            await _sendLock.WaitAsync(_cts.Token);
            acquired = true;
            if (!ReferenceEquals(socket, _client) || socket.State != WebSocketState.Open) return false;
            string json = JsonSerializer.Serialize(data);
            byte[] bytes = Encoding.UTF8.GetBytes(json);
            using var send = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
            send.CancelAfter(TimeSpan.FromSeconds(5));
            await socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, send.Token);
            return true;
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"[WS] Send xato: {ex.Message}");
            try { socket.Abort(); } catch { }
            return false;
        }
        finally
        {
            if (acquired) _sendLock.Release();
        }
    }

    // Derive the interface from the cashier's LAN route. A UDP connect only
    // selects the local endpoint and sends no packet. No WAN or DNS probe.
    internal static (string ip, string mac) GetLanIdentity(Uri server)
    {
        IPAddress? route = null;
        if (IPAddress.TryParse(server.Host, out var host) && host.AddressFamily == AddressFamily.InterNetwork)
        {
            try
            {
                using var socket = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
                socket.Connect(host, server.Port);
                route = (socket.LocalEndPoint as IPEndPoint)?.Address;
            }
            catch (SocketException) { }
        }

        const string unknownMac = "00:00:00:00:00:00";
        (string ip, string mac)? fallback = null;
        try
        {
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up || nic.NetworkInterfaceType == NetworkInterfaceType.Loopback)
                    continue;
                var bytes = nic.GetPhysicalAddress().GetAddressBytes();
                var mac = bytes.Length == 6 ? BitConverter.ToString(bytes).Replace('-', ':') : unknownMac;
                foreach (var entry in nic.GetIPProperties().UnicastAddresses)
                {
                    var ip = entry.Address;
                    if (ip.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(ip)) continue;
                    if (ip.Equals(route)) return (ip.ToString(), mac);
                    fallback ??= (ip.ToString(), mac);
                }
            }
        }
        catch (NetworkInformationException) { }
        if (route != null) return (route.ToString(), IPAddress.IsLoopback(route) ? fallback?.mac ?? unknownMac : unknownMac);
        return fallback ?? ("127.0.0.1", unknownMac);
    }
}
