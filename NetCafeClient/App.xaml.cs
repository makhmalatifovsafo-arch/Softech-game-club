using System;
using System.Threading;
using System.Windows;
using NetCafeClient.Services;
using NetCafeClient.Views;
using Softech.Networking;
using WpfApplication = System.Windows.Application;

namespace NetCafeClient;

/// <summary>
/// App.xaml.cs — "Temir Qulf" Asosiy Kirish Nuqtasi.
/// Single-instance mutex, barcha servislarni ulash, lifecycle va admin rejimlarini boshqarish.
/// </summary>
public partial class App : WpfApplication
{
    // ---- Singleton va Dev Mode ----
    public static App? Instance => Current as App;
    public static bool IsDevMode { get; private set; } = false;

    // ---- Single-instance Mutex ----
    private static Mutex? _instanceMutex;
    private readonly CancellationTokenSource _removalStop = new();

    // ---- Windows ----
    private readonly System.Collections.Generic.List<AdminMessageWindow> _adminMessages = new();
    private Window? _barNotice;
    private LockWindow?               _lockWindow;
    private TimeWidgetWindow?         _timeWidget;
    private MaintenanceToolbarWindow? _maintenanceToolbar;

    // ---- Services ----
    private WebSocketClientService? _wsService;
    private DisplayLockManager?     _displayMgr;
    private bool                    _isSessionActive = false;
    private bool _isMaintenance;

    public WebSocketClientService?   WsService          => _wsService;
    public MaintenanceToolbarWindow? MaintenanceToolbar => _maintenanceToolbar;

    // -----------------------------------------------------------------------
    // OnStartup
    // -----------------------------------------------------------------------
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        Softech.Updates.UninstallRegistration.AfterUpgrade(server: false);

        string[] args = e.Args;

        // ---- 0. Dev Mode Tekshiruvi ----
        foreach (string arg in args)
        {
            if (arg.Equals("--dev", StringComparison.OrdinalIgnoreCase) ||
                arg.Equals("--windowed", StringComparison.OrdinalIgnoreCase) ||
                arg.Equals("-dev", StringComparison.OrdinalIgnoreCase))
            {
                IsDevMode = true;
                break;
            }
        }

        // Helper processes must not acquire the main mutex or alter kiosk restrictions.
        if (Array.Exists(args, arg => arg.StartsWith("--watchdog-parent=", StringComparison.Ordinal)))
        {
            WatchdogService.Initialize(args);
            return;
        }

        // ---- 1. Single-instance tekshiruvi ----
        bool isNew;
        _instanceMutex = new Mutex(initiallyOwned: true, ClientRemovalChannel.InstanceName, out isNew);

        if (!isNew)
        {
            // Boshqa nusxa allaqachon ishlayapti
            System.Windows.MessageBox.Show("NetCafeClient allaqachon ishlamoqda.", "Xabar", MessageBoxButton.OK, MessageBoxImage.Information);
            _instanceMutex.Dispose();
            _instanceMutex = null;
            Shutdown();
            return;
        }

        // Dastur qanday yopilishidan qat'i nazar (Ctrl+C yoki taskkill) Taskbarni tiklash kafolati
        AppDomain.CurrentDomain.ProcessExit += (s, ev) =>
        {
            LockWindow.ShowWindowsTaskbar();
            TaskManagerBlocker.DisableRestrictions();
        };


        if (!IsDevMode && !Array.Exists(args, arg => arg == "--update-health"))
        {
            WatchdogService.Initialize(args);
        }

        // ---- 3. Oynalar yaratish ----
        _lockWindow = new LockWindow();
        _timeWidget = new TimeWidgetWindow();
        _maintenanceToolbar = new MaintenanceToolbarWindow();

        // MaintenanceToolbar hodisalariga ulanish
        _maintenanceToolbar.OnRelockRequested += () => Dispatcher.Invoke(RelockAfterService);
        _maintenanceToolbar.OnSettingsRequested += () => Dispatcher.Invoke(() => _lockWindow?.OpenAdminMaintenanceModal());
        _maintenanceToolbar.OnExitRequested += () => Dispatcher.Invoke(AdminGracefulExit);
        if(PlayerDesktop.Enrolled){
            _maintenanceToolbar.UsePlayerMode();
            SessionEnding+=(_,_)=>{
                if(_lockWindow!=null)_lockWindow.IsAllowClosing=true;
                _maintenanceToolbar?.Hide();
                try{WatchdogService.PrepareForUpdate();}catch{WatchdogService.RequestGracefulShutdown();}
            };
        }

        // ---- 4. KeyboardHook ga LockWindow ni bildirish ----
        KeyboardHook.LockWindowRef = new WeakReference<LockWindow>(_lockWindow);

        // ---- 5. DisplayLockManager ----
        _displayMgr = new DisplayLockManager(_lockWindow);

        // Lock-only mode leaves the club's shell, USB policy and launchers alone.
        // Keyboard and Task Manager restrictions are applied only while locked.

        // ---- 6. Dastur ochilishi bilanoq ekranni qulflash ----
        LockScreen();

        // ---- 7. WebSocket xizmatini initsializatsiya qilish ----
        _wsService = new WebSocketClientService();
        _lockWindow.SetPcNumber(_wsService.PcNumber);
        _lockWindow.SetServerStatus(false,_wsService.DeskWarning);
        _lockWindow.LinkCheckRequested += _wsService.RequestLinkCheck;
        _wsService.OnLinkChanged += state => Dispatcher.InvokeAsync(() =>
        {
            if(!_wsService.IsLoginReady && !_wsService.ServerLocked)
                _lockWindow.SetLinkState(_wsService.IsConnected ? DeskLink.Sync : state,_wsService.DeskWarning);
        });
        _maintenanceToolbar.SetPcInfo(_wsService.PcNumber);
        _wsService.OnGameMenu += ReceiveGameMenu;
        _wsService.ShellState=()=>PlayerState;

        // ---- 8. LockWindow login va QR hodisalari ----
        _lockWindow.OnLoginRequested += (username, password, minutes) =>
        {
            if (!_wsService.IsLoginReady) { _lockWindow.SetServerStatus(false,_wsService.DeskWarning); return; }
            _ = _wsService.SendMemberLoginAsync(username, password, minutes);
        };

        _lockWindow.OnQrRefreshRequested += () =>
        {
            _ = _wsService.SendQrRefreshRequestAsync();
        };

        // ---- 9. TimeWidget logout hodisalari ----
        _timeWidget.UpdateAccount = _wsService.UpdateAccountAsync;
        _timeWidget.OnLogoutRequested += async () =>
        {
            if (!_wsService.CanSelfClose) return;
            _timeWidget.SetLogoutPending(true);
            try
            {
                if (!await _wsService.SendLogoutAsync())
                    System.Windows.MessageBox.Show("Server seans yopilganini tasdiqlamadi. Qayta urinib ko‘ring yoki kassirga murojaat qiling.", "Seansni yakunlash");
            }
            finally { _timeWidget.SetLogoutPending(false); }
        };
        _timeWidget.OnSessionExpired += () => Dispatcher.Invoke(() =>
        {
            // The local monotonic timer also protects a PC disconnected from LAN.
            _lockWindow?.ResetFields();
            LockScreen();
            if (_wsService.CanSelfClose) _ = _wsService.SendLogoutAsync();
        });

        // ---- 10. WebSocket hodisalariga ulanish ----

        _wsService.OnConnectionStatusChanged += isConnected =>
        {
            Dispatcher.Invoke(() =>
            {
                if (_wsService!=null && isConnected)
                {
                    _lockWindow?.SetPcNumber(_wsService.PcNumber);
                    _maintenanceToolbar?.SetPcInfo(_wsService.PcNumber);
                }
                if(isConnected)_lockWindow?.SetLinkState(DeskLink.Sync,_wsService?.DeskWarning);
                else _lockWindow?.SetServerStatus(false,_wsService?.DeskWarning);
                _timeWidget?.SetServerConnected(isConnected);
                RefreshGameState();
            });
        };

        _wsService.OnPcConfigReceived += (zoneName, pricePerHour, formattedRate, qrToken) =>
        {
            Dispatcher.Invoke(() =>
            {
                _lockWindow?.SetZoneInfo(zoneName, pricePerHour, formattedRate);
                if(_wsService.IsLoginReady)_lockWindow?.SetServerStatus(true,_wsService.DeskWarning);
                if (!string.IsNullOrEmpty(qrToken))
                {
                    _lockWindow?.SetQrToken(qrToken);
                }
            });
        };

        _wsService.OnLockScreen += () =>
        {
            Dispatcher.Invoke(LockScreen);
        };

        _wsService.OnMemberLoginSuccess += (sessionId, balance, remainingSeconds, username) =>
        {
            if (!_wsService.CanSelfClose) return;
            Dispatcher.Invoke(() =>
            {
                if(!CanBeginPlayerSession())return;
                _isSessionActive = true;
                _lockWindow?.ResetFields();
                UnlockScreen();
                _timeWidget?.StartMemberSession(username, balance, remainingSeconds, _wsService.PcNumber);
                PresentLibrary(balance);
            });
        };

        _wsService.OnMemberLoginFailed += error =>
        {
            Dispatcher.Invoke(() => _lockWindow?.ShowError(error));
        };

        _wsService.OnBalanceUpdate += balance =>
        {
            Dispatcher.Invoke(() =>
            {
                _timeWidget?.UpdateBalance(balance);
                if(_library!=null&&_isSessionActive){
                    _funds=balance;_library.UpdateAccount(_timeWidget?.MemberName,balance);
                    _shop?.SetClientContext(_wsService.PcNumber,_timeWidget?.MemberName??"Mehmon",balance,_timeWidget?.MemberName!=null);
                }
            });
        };

        _wsService.OnStartSession += (sessionId, remainingSeconds, tariffName, customerName, clientBalance) =>
        {
            Dispatcher.Invoke(() =>
            {
                if(!CanBeginPlayerSession())return;
                _isSessionActive = true;
                _lockWindow?.SetBookingReserved(false);
                // 1. Reset & Hide Lock Screen
                _lockWindow?.ResetFields();
                UnlockScreen();

                // PresentLibrary is gated by the club preference and local player profile.
                // 3. Time Widget
                if (_wsService.CanSelfClose && clientBalance.HasValue)
                {
                    _timeWidget?.StartMemberSession(customerName, clientBalance.Value, remainingSeconds, _wsService.PcNumber);
                }
                else
                {
                    _timeWidget?.StartStandardSession(remainingSeconds, tariffName, _wsService.PcNumber, customerName);
                }
                PresentLibrary(clientBalance);
            });
        };

        _wsService.OnUpdateTime += remainingSeconds =>
        {
            _timeWidget?.UpdateTime(remainingSeconds);
        };
        _wsService.OnSessionInfo += info => _timeWidget?.UpdateSessionInfo(info);
        _wsService.OnBookingState += reserved => Dispatcher.Invoke(() => {
            if (!_isSessionActive) _lockWindow?.SetBookingReserved(reserved);
        });

        _wsService.OnStopSession += reason =>
        {
            Dispatcher.Invoke(() =>
            {
                _barNotice?.Close();
                _isSessionActive = false;
                _timeWidget?.StopSession();
                _lockWindow?.ResetFields();
                if(_wsService.IsLoginReady)_lockWindow?.SetServerStatus(true,_wsService.DeskWarning);
                LockScreen();
                AutoUpdateService.Instance.OnSessionEnded();
            });
        };

        _wsService.OnAdminMessage += (title, message) => Dispatcher.Invoke(() => {
            var notice = new NetCafeClient.Views.AdminMessageWindow(title, message);
            _adminMessages.Add(notice);
            notice.Closed += (_, _) => _adminMessages.Remove(notice);
            if (_lockWindow?.IsVisible == true) notice.Owner = _lockWindow;
            notice.Show();
        });

        _wsService.OnBarStatus += status =>
        {
            if(!_isSessionActive||_isMaintenance)return;
            _barNotice?.Close();
            var area=SystemParameters.WorkArea;
            var notice=new Window {
                WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,ShowActivated=false,
                ShowInTaskbar=false,Topmost=true,SizeToContent=SizeToContent.Height,
                Width=Math.Min(420,area.Width-32),Top=area.Top+70,
                Background=new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(18,31,42)),
                Content=new System.Windows.Controls.TextBlock{Text=status,FontSize=16,FontWeight=FontWeights.SemiBold,
                    TextWrapping=TextWrapping.Wrap,Margin=new Thickness(18),Foreground=System.Windows.Media.Brushes.White}
            };
            notice.Left=area.Right-notice.Width-16;
            var timer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(7)};
            timer.Tick+=(_,_)=>notice.Close();
            notice.Closed+=(_,_)=>{timer.Stop();if(_barNotice==notice)_barNotice=null;};
            notice.MouseLeftButtonUp+=(_,_)=>notice.Close();
            _barNotice=notice;notice.Show();timer.Start();
        };
        _wsService.OnSessionBarNotice += (sessionId, message, amount) =>
            _ = ShowSessionBarNoticeAfterLockAsync(sessionId, message, amount);
        _wsService.OnMemberSessionEnded += summary =>
            Dispatcher.Invoke(() => _lockWindow?.ShowMemberSessionSummary(summary));

        _wsService.OnPowerCommand += action =>
        {
            Dispatcher.Invoke(() => HandlePowerCommand(action));
        };
        _wsService.OnForceClientUpdate += (commandId, targetVersion) =>
            _ = AutoUpdateService.Instance.ForceCheckAsync(commandId, targetVersion);

        // ---- 10.5. SaaS Anti-Piracy & Remote Kill-Switch Enforcer ----
        _wsService.OnKioskPasswordChanged += () => Dispatcher.InvokeAsync(() => _lockWindow?.InvalidateAdminAccess());
        _wsService.OnDeviceLicenseRestored += () =>
        {
            if (!_isSessionActive && !_isMaintenance) _lockWindow?.ResetFields();
            _lockWindow?.SetServerStatus(_wsService.IsLoginReady,_wsService.DeskWarning);
        };
        _wsService.OnEmergencyLockdown += (reason, message) =>
        {
            Dispatcher.Invoke(() =>
            {
                _isSessionActive = false;
                _timeWidget?.StopSession();
                KeyboardHook.Start();
                TaskManagerBlocker.EnableRestrictions();
                LockWindow.HideWindowsTaskbar();
                LockScreen();
                _lockWindow?.ShowEmergencyLockdown(reason, message);
            });
        };

        // ---- 11. OTA holati birinchi handshake ichida ham aniq bo'lishi kerak ----
        AutoUpdateService.Instance.Initialize(null, () => _isSessionActive, () => _isMaintenance);
        AutoUpdateService.Instance.StartPeriodicChecks(TimeSpan.FromSeconds(60));

        // ---- 12. WebSocket ulanishni boshlash ----
        _wsService.Start();
        if (!IsDevMode && System.IO.File.Exists(System.IO.Path.Combine(AppContext.BaseDirectory, Softech.Updates.UninstallRegistration.Tool)))
            _ = ClientRemovalChannel.Listen(AppContext.BaseDirectory, token => Dispatcher.InvokeAsync(() =>
            {
                if (token.IsCancellationRequested || Dispatcher.HasShutdownStarted || _isSessionActive || _wsService.HasActiveSession)
                    return false;
                if(PlayerDesktop.Enrolled){
                    try{PlayerDesktop.OpenWindows();}catch{return false;}
                }
                _wsService.Stop();
                Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Send, new Action(AdminGracefulExit));
                return true;
            }, System.Windows.Threading.DispatcherPriority.Normal, token).Task, _removalStop.Token);
        int healthArg = Array.IndexOf(args, "--update-health");
        if (healthArg >= 0 && healthArg + 1 < args.Length)
        {
            System.IO.File.WriteAllText(args[healthArg + 1], "ready");
            // The updater owns crash recovery until its health check completes.
            _ = System.Threading.Tasks.Task.Run(async () =>
            {
                await System.Threading.Tasks.Task.Delay(TimeSpan.FromSeconds(12));
                AutoUpdateService.Instance.ConfirmInstalled();
                await System.Threading.Tasks.Task.Delay(TimeSpan.FromSeconds(33));
                if (!IsDevMode) WatchdogService.Initialize(Array.Empty<string>());
            });
        }
    }

    // -----------------------------------------------------------------------
    // Admin Commands & Maintenance
    // -----------------------------------------------------------------------

    /// <summary>
    /// Admin tomonidan kioskni butunlay xavfsiz yopish (Chiqish)
    /// </summary>
    public void AdminGracefulExit()
    {
        _isSessionActive=false;
        try
        {
            if(PlayerDesktop.Enrolled){
                try{WatchdogService.PrepareForUpdate();}catch{WatchdogService.RequestGracefulShutdown();}
            }else WatchdogService.RequestGracefulShutdown();
            _maintenanceToolbar?.Hide();
            KeyboardHook.Stop();
            TaskManagerBlocker.DisableRestrictions();
            LockWindow.ShowWindowsTaskbar();

            _displayMgr?.Dispose();
            if (_lockWindow != null)
            {
                _lockWindow.IsAllowClosing = true;
                _lockWindow.Close();
            }

            _maintenanceToolbar?.Close();
            _timeWidget?.Close();

            _instanceMutex?.ReleaseMutex();
            _instanceMutex?.Dispose();

            Shutdown(0);
        }
        catch
        {
            Environment.Exit(0);
        }
    }

    /// <summary>
    /// Admin texnik rejimi — qulfni vaqtinchalik yashirib, ekranni ochish
    /// </summary>
    public void EnableMaintenanceMode()
    {
        if(_isMaintenance)return;
        if(_isSessionActive||_wsService?.HasActiveSession==true){
            _lockWindow?.ShowError("Texnik xizmatdan oldin seansni kassada yoping.");
            return;
        }
        try{
            PlayerDesktop.OpenWindows();
            _desktopOpened=PlayerDesktop.Enrolled;
        }catch(Exception){
            System.Windows.MessageBox.Show("Ish stoli ochilmadi. Alohida Windows administrator hisobini tekshiring.","Softech");
            return;
        }
        HideLibrary();
        _isMaintenance = true;
        _wsService?.ReportMaintenance();
        try
        {
            _lockWindow?.Hide();
            _displayMgr?.HideLock();
            KeyboardHook.Stop();
            LockWindow.ShowWindowsTaskbar();
            TaskManagerBlocker.DisableRestrictions();

            _maintenanceToolbar?.SetPcInfo(_wsService?.PcNumber ?? 1);
            _maintenanceToolbar?.Show();
            _maintenanceToolbar?.Activate();
            if(_desktopOpened)_=CheckMaintenanceDesktopAsync();
        }
        catch (Exception ex)
        {
            LockScreen();
            System.Diagnostics.Debug.WriteLine($"[Maintenance] Xato: {ex.Message}");
        }
    }

    /// <summary>
    /// Kiosk konfiguratsiyasini saqlash va yangilash
    /// </summary>
    internal void Rebind(DeskBinding binding)
    {
        if (_isSessionActive || _isMaintenance || _wsService == null)
            throw new InvalidOperationException("Seans yoki texnik xizmat vaqtida qayta ulab bo‘lmaydi.");
        _wsService.Rebind(binding);
        _lockWindow?.SetPcNumber(binding.Pc);
        _maintenanceToolbar?.SetPcInfo(binding.Pc);
    }

    public void SaveConfiguration(int pcNumber, string serverUrl)
    {
        _wsService?.UpdateConfig(pcNumber, serverUrl);
        _lockWindow?.SetPcNumber(pcNumber);
        _maintenanceToolbar?.SetPcInfo(pcNumber);
    }

    // -----------------------------------------------------------------------
    // Power Command Handler
    // -----------------------------------------------------------------------
    private void HandlePowerCommand(string action)
    {
        switch (action)
        {
            case "SHUTDOWN":
                ExecuteShutdown("/s /t 2 /f /c \"Softech Admin buyrug'i bilan o'chirilmoqda\"");
                break;

            case "REBOOT":
                ExecuteShutdown("/r /t 2 /f /c \"Softech Admin buyrug'i bilan qayta ishga tushirilmoqda\"");
                break;

            case "LOCK":
                _timeWidget?.StopSession();
                LockScreen();
                break;

            case "UNLOCK":
                UnlockScreen();
                break;
        }
    }

    private static void ExecuteShutdown(string arguments)
    {
        if (IsDevMode) return; // One-PC testing must never power off the host.
        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
            {
                FileName        = "shutdown",
                Arguments       = arguments,
                CreateNoWindow  = true,
                UseShellExecute = false
            });
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"[PowerCmd] xato: {ex.Message}");
        }
    }

    private async System.Threading.Tasks.Task ShowSessionBarNoticeAfterLockAsync(string sessionId, string message, double amount)
    {
        // STOP_SESSION and LOCK_SCREEN arrive back-to-back. Let the lock screen
        // finish resetting first, otherwise its redraw can immediately hide the
        // checkout notice. A newly-started session must never receive an old notice.
        await System.Threading.Tasks.Task.Delay(250);
        await Dispatcher.InvokeAsync(() =>
        {
            if (!_isSessionActive)
                _lockWindow?.ShowSessionBarNotice(sessionId, message, amount);
        });
    }

    // -----------------------------------------------------------------------
    // Lock / Unlock Screen
    // -----------------------------------------------------------------------
    private void LockScreen()
    {
        _barNotice?.Close();
        _isMaintenance = false;
        _isSessionActive = false;
        _lockWindow?.InvalidateAdminAccess();
        HideLibrary();
        ApplyGameMenu();
        // 1. Vidjetni yashirish
        _timeWidget?.StopSession();
        _maintenanceToolbar?.Hide();

        if (IsDevMode)
        {
            // Dev rejimda faqat bitta standart oynada ko'rsatish
            if (_lockWindow != null)
            {
                _lockWindow.WindowStyle = WindowStyle.SingleBorderWindow;
                _lockWindow.ResizeMode = ResizeMode.CanResize;
                _lockWindow.Width = 1280;
                _lockWindow.Height = 760;
                _lockWindow.WindowState = WindowState.Normal;
                _lockWindow.WindowStartupLocation = WindowStartupLocation.CenterScreen;
                _lockWindow.Topmost = false;
                _lockWindow.ShowInTaskbar = true;
                _lockWindow.Show();
                _lockWindow.Activate();
            }
            KeyboardHook.Start();
        }
        else
        {
            // 2. Production qulf oynasini ko'rsatish (DisplayLockManager orqali)
            _displayMgr?.ShowLock();

            // 3. Klaviatura hookini yoqish
            KeyboardHook.Start();

            // 4. Task Manager va tizim cheklovlarini yoqish
            TaskManagerBlocker.EnableRestrictions();
        }
        if (_lockWindow?.IsVisible == true)
            foreach (var notice in _adminMessages) { notice.Owner = _lockWindow; notice.Show(); }
    }

    private void UnlockScreen()
    {
        // Keep messages visible when their lock-screen owner is hidden.
        foreach (var notice in _adminMessages) notice.Owner = null;
        // 1. Qulf oynasini yashirish
        _displayMgr?.HideLock();
        if (_lockWindow != null)
        {
            _lockWindow.Hide();
        }
        _maintenanceToolbar?.Hide();

        // 2. Klaviaturani ochish
        KeyboardHook.Stop();

        // 3. Task Manager cheklovlarini olib tashlash va Taskbarni ko'rsatish
        TaskManagerBlocker.DisableRestrictions();
        if(!_currentMenu.Enabled)LockWindow.ShowWindowsTaskbar();
    }

    // -----------------------------------------------------------------------
    // OnExit — Tizimni asl holatiga qaytarish
    // -----------------------------------------------------------------------
    protected override void OnExit(ExitEventArgs e)
    {
        _removalStop.Cancel();
        if (_instanceMutex == null)
        {
            base.OnExit(e);
            return;
        }

        try
        {
            AutoUpdateService.Instance.Stop();
            _wsService?.Stop();
            KeyboardHook.Stop();
            TaskManagerBlocker.DisableRestrictions();
            LockWindow.ShowWindowsTaskbar();
            _displayMgr?.Dispose();

            _maintenanceToolbar?.Close();


            _instanceMutex?.ReleaseMutex();
            _instanceMutex?.Dispose();
        }
        catch { /* ignore */ }

        base.OnExit(e);
    }
}
