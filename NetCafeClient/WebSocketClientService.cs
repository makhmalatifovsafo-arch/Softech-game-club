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
    private string _pcNumberStr = "PC-01";

    [JsonPropertyName("serverUrl")]
    public string ServerUrl { get; set; } = "ws://localhost:5000/ws";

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
        if (val is JsonElement el)
        {
            if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out int n))
                return $"PC-{n:D2}";
            string str = el.GetString() ?? "PC-01";
            return string.IsNullOrWhiteSpace(str) ? "PC-01" : str.Trim();
        }
        if (val != null)
        {
            string s = val.ToString() ?? "PC-01";
            if (int.TryParse(s, out int n))
                return $"PC-{n:D2}";
            return string.IsNullOrWhiteSpace(s) ? "PC-01" : s.Trim();
        }
        return "PC-01";
    }

    [JsonIgnore]
    public int NumericPcNumber
    {
        get
        {
            var match = System.Text.RegularExpressions.Regex.Match(_pcNumberStr, @"\d+");
            return match.Success && int.TryParse(match.Value, out int n) ? n : 1;
        }
    }
}

// ============================================================
// WebSocket Client Service  — "Temir Qulf" Communication Core
// ============================================================
public class WebSocketClientService
{
    private readonly ConfigModel             _config;
    private          ClientWebSocket?        _client;
    private          CancellationTokenSource _cts = new();
    private readonly SemaphoreSlim _sendLock = new(1, 1);

    public event Action<string, string>? OnAdminMessage;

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
    public event Action<string, double, string, string>?       OnPcConfigReceived;   // zoneName, pricePerHour, formattedRate, qrToken
    public event Action<string, string>?                       OnEmergencyLockdown;  // reason, message (SaaS Remote Kill-Switch)

    // ---- Properties ----
    public bool   IsConnected     => _client?.State == WebSocketState.Open;
    public event Action<MemberSessionSummary>? OnMemberSessionEnded;
    private TaskCompletionSource<bool>? _logoutResponse;
    private volatile string? _activeSessionId;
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

    public WebSocketClientService()
    {
        _config = LoadConfig();
    }

    public void UpdateConfig(string pcNumber, string serverUrl)
    {
        var next = new ConfigModel
        {
            RawPcNumber = pcNumber,
            ServerUrl = Softech.Networking.ServerAddress.Normalize(serverUrl),
            HeartbeatIntervalSeconds = _config.HeartbeatIntervalSeconds
        };
        if (!SaveConfigFile(next))
            throw new ArgumentException("Sozlamalar saqlanmadi. config.json fayli va yozish ruxsatini tekshiring.");
        _config.RawPcNumber = next.PcNumber;
        _config.ServerUrl = next.ServerUrl;
        ReconnectNow();
    }

    public void UpdateConfig(int pcNumber, string serverUrl, string? workstationName = null)
        => UpdateConfig(workstationName ?? $"PC-{pcNumber:D2}", serverUrl);

    internal void Rebind(DeskBinding binding)
    {
        binding.Save(GetConfigFilePath());
        _config.RawPcNumber = $"PC-{binding.Pc:D2}";
        _config.ServerUrl = $"ws://{binding.Server}:5000/ws";
        _config.HeartbeatIntervalSeconds = 5;
        ReconnectNow();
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
        return Path.Combine(AppContext.BaseDirectory, "config.json");
    }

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
            payload["serverUrl"] = config.ServerUrl;
            // Client Setup stores both aliases. The last one read wins on restart.
            payload["pcNumber"] = config.PcNumber;
            payload["workstationName"] = config.PcNumber;
            payload["heartbeatIntervalSeconds"] = config.HeartbeatIntervalSeconds;
            KioskPolicy.WriteAtomic(path, payload);
            return true;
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

    public void Start() => Task.Run(ConnectionLoop);

    public void Stop()
    {
        try { _cts.Cancel(); } catch { /* ignore */ }
    }

    // -----------------------------------------------------------------------
    // Config Loader (AppContext.BaseDirectory)
    // -----------------------------------------------------------------------

    private ConfigModel LoadConfig()
    {
        string path = GetConfigFilePath();
        try
        {
            if (File.Exists(path))
            {
                string json = File.ReadAllText(path);
                var options = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
                var loaded = JsonSerializer.Deserialize<ConfigModel>(json, options);
                if (loaded != null)
                {
                    return loaded;
                }
            }
        }
        catch { /* fallback to defaults */ }

        // Defaults are for this process only when stored settings cannot be parsed.
        var def = new ConfigModel
        {
            ServerUrl = "ws://localhost:5000/ws",
            RawPcNumber = "PC-01",
            HeartbeatIntervalSeconds = 5
        };

        if (!File.Exists(path)) SaveConfigFile(def);
        return def;
    }

    // -----------------------------------------------------------------------
    // Connection Loop (auto-reconnect with exponential back-off 2-5s)
    // -----------------------------------------------------------------------

    private async Task ConnectionLoop()
    {
        int retryDelay = 2000;

        while (!_cts.IsCancellationRequested)
        {
            try
            {
                _client = new ClientWebSocket();
                _client.Options.KeepAliveInterval = TimeSpan.FromSeconds(15);

                using (var connect = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token))
                {
                    connect.CancelAfter(TimeSpan.FromSeconds(7));
                    await _client.ConnectAsync(new Uri(_config.ServerUrl), connect.Token);
                }
                _bookingStateAt = 0;

                // Dispatch connection state
                System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                {
                    OnConnectionStatusChanged?.Invoke(true);
                });

                retryDelay = 2000; // reset back-off on success

                // BUG 1: Immediately send handshake { "type": "CLIENT_HELLO", "pcNumber": "PC-01", "ip": "CLIENT_LOCAL_IP" }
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
                System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                {
                    OnConnectionStatusChanged?.Invoke(false);
                });
            }
            finally
            {
                System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                {
                    OnConnectionStatusChanged?.Invoke(false);
                });
                _client?.Dispose();
                _client = null;
            }

            try
            {
                await Task.Delay(retryDelay, _cts.Token);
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
        var (localIp, mac) = GetLanIdentity(new Uri(_config.ServerUrl));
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
                kioskKey = _kiosk.ChannelKey,
                bookingScreenVersion = 1,
                sessionSyncVersion = 1,
                activeSessionId = _activeSessionId,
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
                        activeSessionId = _activeSessionId,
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
                receive.CancelAfter(TimeSpan.FromSeconds(18));
                WebSocketReceiveResult result;
                msgBuilder.Clear();

                do
                {
                    result = await _client.ReceiveAsync(new ArraySegment<byte>(buffer), receive.Token);
                    if (result.MessageType == WebSocketMessageType.Close) return;
                    msgBuilder.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                }
                while (!result.EndOfMessage);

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

            switch (eventName.ToUpperInvariant())
            {
                case "KIOSK_POLICY":
                {
                    var ack = _kiosk.Receive(data, GetConfigFilePath(), () => OnKioskPasswordChanged?.Invoke());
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
                case "BAR_ORDER_RECEIVED":
                    _barOrderResponse?.TrySetResult(true);
                    break;
                case "BAR_ORDER_REJECTED":
                    _barOrderResponse?.TrySetException(new InvalidOperationException(data.TryGetProperty("reason", out var barReason) ? barReason.GetString() : "Buyurtma rad etildi."));
                    break;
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
                        OnEmergencyLockdown?.Invoke(reason, msg);
                    });
                    break;
                }

                // ---- Ekran Qulflash ----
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

                // ---- BUG 3: Dynamic Pricing CONFIG_UPDATE ----
                case "CONFIG_UPDATE":
                case "PC_CONFIG":
                case "ZONE_INFO_UPDATE":
                {
                    string zone = data.TryGetProperty("zoneName", out var zn) ? (zn.GetString() ?? "STANDARD") : "STANDARD";
                    double price = data.TryGetProperty("pricePerHour", out var pph) && pph.ValueKind == JsonValueKind.Number ? pph.GetDouble() : 10000;
                    string formatted = data.TryGetProperty("rateFormatted", out var rf) ? (rf.GetString() ?? $"{price:N0} UZS / soat".Replace(",", " ")) : $"{price:N0} UZS / soat".Replace(",", " ");
                    string qr = data.TryGetProperty("qrToken", out var qt) ? (qt.GetString() ?? "") : "";

                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        OnPcConfigReceived?.Invoke(zone, price, formatted, qr);
                    });
                    break;
                }

                // ---- Handshake ACK ----
                case "HANDSHAKE_ACK":
                {
                    string zone = data.TryGetProperty("zoneName", out var zn) ? (zn.GetString() ?? "STANDARD") : "STANDARD";
                    double price = data.TryGetProperty("pricePerHour", out var pph) && pph.ValueKind == JsonValueKind.Number ? pph.GetDouble() : 10000;
                    string formatted = data.TryGetProperty("rateFormatted", out var rf) ? (rf.GetString() ?? $"{price:N0} UZS / soat".Replace(",", " ")) : $"{price:N0} UZS / soat".Replace(",", " ");
                    string qr = data.TryGetProperty("qrToken", out var qt) ? (qt.GetString() ?? "") : "";

                    System.Windows.Application.Current?.Dispatcher.Invoke(() =>
                    {
                        OnPcConfigReceived?.Invoke(zone, price, formatted, qr);
                    });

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
        var fingerprint = JsonSerializer.Serialize(new { items, totalAmount, pType, note });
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
            await SendRawAsync(msg);
            await completion.Task.WaitAsync(TimeSpan.FromSeconds(10));
            _barRetryId = null; _barRetryBody = null;
        }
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
