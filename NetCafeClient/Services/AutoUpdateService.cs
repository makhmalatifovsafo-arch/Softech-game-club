using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using Softech.Updates;

namespace NetCafeClient.Services;

public sealed record ClientUpdateReport(
    string Status,
    string CurrentVersion,
    string? TargetVersion,
    long? CommandId,
    string? Error,
    string? ReceiptId,
    DateTimeOffset UpdatedAt);

public sealed class AutoUpdateService
{
    public static AutoUpdateService Instance { get; } = new();
    private readonly HttpClient http = new() { Timeout = TimeSpan.FromMinutes(15) };
    private readonly SemaphoreSlim checkLock = new(1, 1);
    private readonly SemaphoreSlim applyLock = new(1, 1);
    private readonly CancellationTokenSource stopping = new();
    private Func<bool>? sessionActive;
    private Func<bool>? maintenance;
    private string? staged;
    private string? stagedVersion;
    private int idleSeconds = 10;
    private DateTime nextApplyAttempt;
    private readonly object stateLock = new();
    private ClientUpdateReport updateReport;
    private readonly string root = AppContext.BaseDirectory;
    private readonly string staging;
    public string CurrentVersion { get; } = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "1.0.0";
    public string? StagedVersion => stagedVersion;
    public bool IsUpdateStaged => staged != null;
    public bool IsChecking { get; private set; }
    private string? fallbackManifest;
    private volatile int downloadPercent=-1;
    public int DownloadPercent => downloadPercent;
    public bool IsDownloading { get; private set; }
    public string? ManifestUrl { get; set; }

    private AutoUpdateService()
    {
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Softech-Updater/2.0");
        // Per-installation staging avoids collisions between separate installations.
        staging = Path.Combine(root, "updates", "staging");
        updateReport = LoadReport();
        if (updateReport.Status == "INSTALLING" && updateReport.TargetVersion == CurrentVersion)
            SetReport("VERIFYING", CurrentVersion, updateReport.CommandId, null,
                updateReport.ReceiptId ?? Guid.NewGuid().ToString("N"));
        else if ((updateReport.Status is "INSTALLING" or "VERIFYING") && updateReport.TargetVersion is { } failed && IsFailedVersion(failed))
            SetReport("ERROR", failed, updateReport.CommandId, "Yangi versiya sog‘lom ishga tushmadi; oldingi client tiklandi.", updateReport.ReceiptId);
    }

    public ClientUpdateReport GetReport()
    {
        lock (stateLock) return updateReport;
    }

    // Called only after the updater health handshake and the startup grace period.
    public void ConfirmInstalled()
    {
        var report=GetReport();
        // Old builds sometimes persisted a canceled dispatcher invocation after
        // committing the handover. Reconcile only the exact build that booted.
        bool canceledHandover = report.Status == "ERROR" && report.ReceiptId != null &&
            report.Error == "A task was canceled." && !IsFailedVersion(CurrentVersion);
        if ((report.Status == "VERIFYING" || canceledHandover) && report.TargetVersion == CurrentVersion)
            SetReport("INSTALLED", CurrentVersion, report.CommandId, null, report.ReceiptId);
    }

    private ClientUpdateReport LoadReport()
    {
        try
        {
            var saved = JsonSerializer.Deserialize<ClientUpdateReport>(File.ReadAllText(Path.Combine(root, "client-update-state.json")));
            if (saved != null) return saved with { CurrentVersion = CurrentVersion };
        }
        catch { }
        return new("IDLE", CurrentVersion, null, null, null, null, DateTimeOffset.UtcNow);
    }

    private void SetReport(string status, string? target = null, long? commandId = null, string? error = null, string? receiptId = null, bool resetCommand = false)
    {
        ClientUpdateReport report;
        lock (stateLock)
        {
            string? nextTarget=target ?? updateReport.TargetVersion;
            long? nextCommand=resetCommand ? commandId : commandId ?? updateReport.CommandId;
            string? nextError=string.IsNullOrWhiteSpace(error) ? null : error[..Math.Min(error.Length, 300)];
            string? nextReceipt=receiptId ?? updateReport.ReceiptId;
            if (updateReport.Status==status && updateReport.CurrentVersion==CurrentVersion && updateReport.TargetVersion==nextTarget &&
                updateReport.CommandId==nextCommand && updateReport.Error==nextError && updateReport.ReceiptId==nextReceipt) return;
            report = new(status, CurrentVersion, target ?? updateReport.TargetVersion,
                nextCommand, nextError, nextReceipt, DateTimeOffset.UtcNow);
            updateReport = report;
        }
        try
        {
            string file = Path.Combine(root, "client-update-state.json"), temporary = file + ".tmp";
            File.WriteAllText(temporary, JsonSerializer.Serialize(report, PackageManifest.JsonOptions));
            File.Move(temporary, file, true);
        }
        catch { }
    }

    public void Initialize(string? manifestUrl, Func<bool> isSessionActiveFunc, Func<bool>? isMaintenance = null)
    {
        sessionActive = isSessionActiveFunc;
        maintenance = isMaintenance;
        ManifestUrl = manifestUrl;
        try
        {
            using var config = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "config.json")));
            if (config.RootElement.TryGetProperty("updateIdleSeconds", out var idle))
                idleSeconds = idle.GetInt32() == 30 ? 10 : Math.Clamp(idle.GetInt32(), 5, 3600);
            if(config.RootElement.TryGetProperty("updateFallbackManifestUrl",out var backup) &&
                Uri.TryCreate(backup.GetString(),UriKind.Absolute,out var trusted) && trusted.Scheme=="https" && trusted.UserInfo=="")
                fallbackManifest=trusted.AbsoluteUri;
            if (ManifestUrl == null && config.RootElement.TryGetProperty("updateManifestUrl", out var url))
                ManifestUrl = url.GetString();
        }
        catch { }
        ManifestUrl ??= "https://github.com/makhmalatifovsafo-arch/Softech-game-club/releases/latest/download/version.json";
        // Update storage is optional at startup; create it inside the guarded
        // download operation so disk/permission failures cannot stop the kiosk.
    }

    private static Uri TrustedUrl(string value)
    {
        var uri=new Uri(value,UriKind.Absolute);
        if(uri.UserInfo!="" || uri.Fragment!="" || (uri.Scheme!="https" && !(uri.IsLoopback && uri.Scheme=="http")))
            throw new InvalidDataException("HTTPS update URL required.");
        return uri;
    }

    private async Task<JsonDocument> ReadManifestAsync(string url)
    {
        using var deadline=CancellationTokenSource.CreateLinkedTokenSource(stopping.Token);
        deadline.CancelAfter(TimeSpan.FromSeconds(60));
        using var response=await http.GetAsync(TrustedUrl(url),HttpCompletionOption.ResponseHeadersRead,deadline.Token);
        response.EnsureSuccessStatusCode();
        await response.Content.LoadIntoBufferAsync(1024*1024).WaitAsync(deadline.Token);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(deadline.Token));
    }

    private async Task<JsonDocument> FetchManifestAsync()
    {
        for(int attempt=0;;attempt++)
        {
            try { return await ReadManifestAsync(attempt>=3 ? fallbackManifest! : ManifestUrl!); }
            catch(Exception e) when(!stopping.IsCancellationRequested && attempt<(fallbackManifest==null?2:5) &&
                    e is HttpRequestException or OperationCanceledException or IOException)
            { await Task.Delay(1000 << (attempt%3),stopping.Token); }
        }
    }

    private async Task DownloadPackageAsync(Uri uri,string zip,string version,string hash)
    {
        for(int attempt=0;;attempt++)
        {
            if(attempt==3){
                using var mirror=await ReadManifestAsync(fallbackManifest!);
                var asset=mirror.RootElement.GetProperty("client");
                if(mirror.RootElement.GetProperty("version").GetString()!=version ||
                   !hash.Equals(asset.GetProperty("sha256").GetString(),StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Mirror version or hash mismatch.");
                uri=TrustedUrl((asset.TryGetProperty("downloadUrl",out var backup)?backup:asset.GetProperty("url")).GetString()!);
            }
            try{
                long offset=File.Exists(zip)?new FileInfo(zip).Length:0;
                using var request=new HttpRequestMessage(HttpMethod.Get,uri);
                if(offset>0) request.Headers.Range=new System.Net.Http.Headers.RangeHeaderValue(offset,null);
                using var timeout=CancellationTokenSource.CreateLinkedTokenSource(stopping.Token);
                timeout.CancelAfter(TimeSpan.FromSeconds(90));
                using var response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
                if((int)response.StatusCode==416 && offset>0) File.Delete(zip);
                response.EnsureSuccessStatusCode();
                var range=response.Content.Headers.ContentRange;
                bool resume=(int)response.StatusCode==206;
                if(resume && (offset==0 || range?.From!=offset || range?.Length==null || range.To!=range.Length-1))
                    throw new InvalidDataException("Invalid content range.");
                if(!resume && offset>0){ File.Delete(zip);offset=0; }
                timeout.CancelAfter(TimeSpan.FromHours(1));
                await using var stream=await response.Content.ReadAsStreamAsync(timeout.Token);
                await UpdateStorage.DownloadAsync(stream,zip,resume?range!.Length:response.Content.Headers.ContentLength,
                    timeout.Token,offset,percent=>downloadPercent=percent);
                return;
            }
            catch(Exception e) when(!stopping.IsCancellationRequested && attempt<(fallbackManifest==null?2:5) &&
                    e is HttpRequestException or OperationCanceledException or IOException)
            { await Task.Delay(1000 << (attempt%3),stopping.Token); }
        }
    }

    public void StartPeriodicChecks(TimeSpan? interval = null)
    {
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(5), stopping.Token);
                while (!stopping.IsCancellationRequested)
                {
                    await CheckForUpdatesAsync();
                    await Task.Delay(interval ?? TimeSpan.FromSeconds(60), stopping.Token);
                }
            }
            catch (OperationCanceledException) { }
        });
        _ = Task.Run(async () =>
        {
            try
            {
                using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
                while (await timer.WaitForNextTickAsync(stopping.Token)) await TryApplyAsync();
            }
            catch (OperationCanceledException) { }
        });
    }

    public void Stop() => stopping.Cancel();
    public void OnSessionEnded() { /* The one-second safety loop makes the decision. */ }
    public void ApplyStagedUpdate() => _ = TryApplyAsync(); // Manual callers cannot bypass safety.
    public async Task<bool> ForceCheckAsync(long? commandId = null, string? requestedVersion = null)
    {
        // A remote request accelerates download/staging, but applying still waits
        // for the kiosk to have no active session and no maintenance window.
        SetReport("REQUESTED", requestedVersion, commandId, null, Guid.NewGuid().ToString("N"));
        bool found = await CheckForUpdatesAsync(commandId);
        if (!found && !IsUpdateStaged && GetReport().Status == "CHECKING")
            SetReport("INSTALLED", CurrentVersion, commandId, null, GetReport().ReceiptId);
        if (found || IsUpdateStaged) _ = TryApplyAsync();
        return found || IsUpdateStaged;
    }

    public async Task<bool> CheckForUpdatesAsync(long? commandId = null)
    {
        if (!await checkLock.WaitAsync(0)) return false;
        IsChecking = true;
        string? candidate = null;
        bool published = false;
        try
        {
            if (commandId.HasValue) SetReport("CHECKING", null, commandId);
            if (applyLock.CurrentCount == 0) return false;
            await Task.Run(() => UpdateCleanup.OnStartup(root, CurrentVersion));
            using var document=await FetchManifestAsync();
            var manifest = document.RootElement;
            string version = manifest.GetProperty("version").GetString() ?? "";
            if (!System.Text.RegularExpressions.Regex.IsMatch(version, @"^\d+\.\d+\.\d+$"))
                throw new InvalidDataException("Manifest version is invalid.");
            if (Version.Parse(version) <= Version.Parse(CurrentVersion)) return false;
            if (IsFailedVersion(version))
            {
                if(commandId.HasValue)SetReport("ERROR",version,commandId,"Bu versiyaning oldingi o‘rnatilishi muvaffaqiyatsiz tugagan.");
                return false;
            }
            if (stagedVersion == version && staged != null) { SetReport("READY", version, commandId); return true; }
            SetReport("DOWNLOADING", version, commandId, receiptId:commandId.HasValue?null:Guid.NewGuid().ToString("N"), resetCommand:!commandId.HasValue);
            var file = manifest.GetProperty("client");
            string url = file.TryGetProperty("downloadUrl", out var download) ? download.GetString()! : file.GetProperty("url").GetString()!;
            string hash = file.GetProperty("sha256").GetString() ?? "";
            if (!System.Text.RegularExpressions.Regex.IsMatch(hash, "^[a-fA-F0-9]{64}$")) throw new InvalidDataException("SHA256 is required.");
            var uri = new Uri(url);
            if (uri.Scheme != "https" && !(uri.IsLoopback && uri.Scheme == "http")) throw new InvalidDataException("HTTPS download required.");

            string? cached = await Task.Run(() => UpdateStorage.FindStaged(root,version,"client",hash));
            if (cached != null) { staged = cached; stagedVersion = version; SetReport("READY", version, commandId); return true; }

            IsDownloading = true;
            candidate = PackageManifest.ChildPath(root, "updates/staging/v" + version + "-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(candidate);
            string zip = Path.Combine(candidate, "download.zip");
            SetReport("DOWNLOADING",version,commandId);
            await DownloadPackageAsync(TrustedUrl(url),zip,version,hash);
            using (var stream = File.OpenRead(zip))
            {
                if (!Convert.ToHexString(SHA256.HashData(stream)).Equals(hash, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Downloaded package SHA256 mismatch.");
            }
            string extracted = Path.Combine(candidate, "package");
            UpdateStorage.CheckExtractionSpace(zip, extracted);
            ZipFile.ExtractToDirectory(zip, extracted);
            PackageManifest.Validate(extracted, version, "client");
            UpdateJournal.Write(Path.Combine(candidate,"download-receipt.json"),new {sha256=hash});
            File.Delete(zip);
            // Publish the staged state only after the whole package is validated.
            staged = extracted;
            stagedVersion = version;
            SetReport("READY", version, commandId);
            published = true;
            return true;
        }
        catch (Exception ex) { if (commandId.HasValue || IsDownloading) SetReport("ERROR", null, commandId, ex.Message); Log(ex.Message); return false; }
        finally
        {
            // Only this failed attempt is disposable. Keep the last verified
            // package and all rollback/financial data.
            if (!published && candidate != null)
                UpdateCleanup.DeleteOwnedTree(root, Path.GetRelativePath(root, candidate), Log);
            IsChecking = false; IsDownloading = false; downloadPercent=-1; checkLock.Release();
        }
    }

    private bool IsFailedVersion(string version)
    {
        try
        {
            using var failed = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "updates-failed-version.json")));
            return failed.RootElement.GetProperty("version").GetString() == version;
        }
        catch { return false; }
    }

    private bool SafeOnUiThread(bool programsOpen, double idle)
    {
        var app = System.Windows.Application.Current;
        if (app == null || app.Dispatcher.HasShutdownStarted) return false;
        return app.Dispatcher.Invoke(() => IdleSafety.CanApply(sessionActive?.Invoke() ?? true,
            maintenance?.Invoke() ?? true, idle, programsOpen, idleSeconds) && !App.IsDevMode);
    }

    private async Task TryApplyAsync()
    {
        if (staged == null || stagedVersion == null || DateTime.UtcNow < nextApplyAttempt ||
            IsChecking || IsDownloading || !await applyLock.WaitAsync(0)) return;
        string? cancel = null;
        bool committed = false;
        try
        {
            // Third-party kiosk shells (RunPad and similar) intentionally stay
            // open while the PC is locked. Session/maintenance state is the
            // authority; treating the shell as a game postponed updates forever.
            if (!SafeOnUiThread(false, IdleSafety.IdleSeconds()))
            {
                if (sessionActive?.Invoke() == true) SetReport("WAITING_FOR_SESSION", stagedVersion);
                return;
            }
            string handover = Path.Combine(staging, "handover-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(handover);
            string updater = Path.Combine(handover, "SoftechUpdater.exe");
            File.Copy(Path.Combine(staged, "SoftechUpdater.exe"), updater);
            var plan = new UpdatePlan
            {
                Source = staged, Target = root, Version = stagedVersion, Kind = "client",
                ParentPids = new[] { Environment.ProcessId }, RestartExecutable = Path.Combine(root, "NetCafeClient.exe"),
                ReadyFile = Path.Combine(handover, "ready"), CommitFile = Path.Combine(handover, "commit"),
                CancelFile = Path.Combine(handover, "cancel"), HealthFile = Path.Combine(handover, "healthy")
            };
            cancel = plan.CancelFile;
            string planPath = Path.Combine(handover, "plan.json");
            File.WriteAllText(planPath, JsonSerializer.Serialize(plan, PackageManifest.JsonOptions));
            var info = new ProcessStartInfo(updater)
            {
                UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
                WorkingDirectory = handover
            };
            info.ArgumentList.Add("--plan"); info.ArgumentList.Add(planPath);
            using var helper = Process.Start(info) ?? throw new IOException("Updater did not start.");
            var deadline = DateTime.UtcNow.AddSeconds(55);
            while (!File.Exists(plan.ReadyFile))
            {
                if (helper.HasExited || File.Exists(plan.ReadyFile + ".error") || DateTime.UtcNow > deadline)
                    throw new IOException("Updater preparation failed; keeping the current client running.");
                await Task.Delay(100, stopping.Token);
            }
            // Recheck after all disk I/O. A newly started game or mouse movement cancels handover.
            var app = System.Windows.Application.Current;
            app.Dispatcher.Invoke(() =>
            {
                if (!IdleSafety.CanApply(sessionActive?.Invoke() ?? true, maintenance?.Invoke() ?? true,
                    IdleSafety.IdleSeconds(), false, idleSeconds))
                    throw new InvalidOperationException("Computer became busy; update postponed.");
                WatchdogService.PrepareForUpdate();
                SetReport("INSTALLING", stagedVersion);
                File.WriteAllText(plan.CommitFile, stagedVersion);
                committed = true;
                cancel = null;
                app.Shutdown(0);
            });
        }
        // WPF can cancel Dispatcher.Invoke while Shutdown is already in progress.
        // From commit onward only the new client or rollback can report the outcome.
        catch (OperationCanceledException) when (committed) { }
        catch (Exception ex) { nextApplyAttempt = DateTime.UtcNow.AddSeconds(60); SetReport("ERROR", stagedVersion, null, ex.Message); Log(ex.Message); }
        finally
        {
            if (cancel != null) try { File.WriteAllText(cancel, "cancel"); } catch { }
            applyLock.Release();
        }
    }

    private static void Log(string message) => Debug.WriteLine("[AutoUpdate] " + message);
}
