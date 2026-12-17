using System.IO;
using System.Text.Json;
using System.Windows;
using NetCafeClient;

class KioskWindowTest
{
    [STAThread] static void Main(string[] args)
    {
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        System.Threading.SynchronizationContext.SetSynchronizationContext(new System.Windows.Threading.DispatcherSynchronizationContext(app.Dispatcher));
        var path = Path.Combine(AppContext.BaseDirectory, "config.json");
        var next = Environment.GetEnvironmentVariable("TEST_NEXT")!;
        var old = Environment.GetEnvironmentVariable("TEST_OLD")!;
        var config = new { serverUrl = args[0], pcNumber = "PC-0" + args[1], heartbeatIntervalSeconds = 1, preserve = 77 };
        if (!File.Exists(path) || !File.ReadAllText(path).Contains("kioskPolicy"))
            File.WriteAllText(path, Softech.Security.EmergencyPassword.Configure(JsonSerializer.Serialize(config), "", old, old));

        var service = new WebSocketClientService();
        var window = new LockWindow();
        app.Dispatcher.InvokeAsync(async () =>
        {
            try
            {
                var changed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                service.OnKioskPasswordChanged += () => changed.TrySetResult();
                service.Start();
                await changed.Task.WaitAsync(TimeSpan.FromSeconds(14));
                await Task.Delay(400);
                service.Stop();
                var text = File.ReadAllText(path);
                if (text.Contains(next) || JsonDocument.Parse(text).RootElement.GetProperty("preserve").GetInt32() != 77)
                    throw new Exception("Lost configuration or exposed password");

                var flags = System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic;
                var submit = typeof(LockWindow).GetMethod("BtnAdminAuthSubmit_Click", flags)!;
                var busy = typeof(LockWindow).GetField("_adminAuthInProgress", flags)!;
                var granted = typeof(LockWindow).GetField("_adminAccessGranted", flags)!;
                var input = (System.Windows.Controls.PasswordBox)window.FindName("TxtAdminPassword");
                window.OpenAdminMaintenanceModal();
                foreach (string password in new[] { old, next })
                {
                    input.Password = password;
                    submit.Invoke(window, new object[] { null, new RoutedEventArgs() });
                    while ((bool)busy.GetValue(window)!) await Task.Delay(20);
                    if ((bool)granted.GetValue(window)! != (password == next))
                        throw new Exception("Incorrect access decision");
                }
                Console.WriteLine("PASS kiosk window");
                app.Shutdown(0);
            }
            catch (Exception e) { Console.Error.WriteLine(e); app.Shutdown(1); }
        });
        app.Run();
    }
}