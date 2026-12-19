using System.IO;
using System.Text.Json;
using System.Windows;
using NetCafeClient;

class KioskWindowTest
{
    [STAThread] static void Main(string[] args)
    {
        if (args[0] == "move")
        {
            // The old address is unreachable. Substitute only LAN discovery,
            // then exercise real reconnects, proof verification and durable save.
            var file=Path.Combine(AppContext.BaseDirectory,"config.json");
            var device=DeskRecovery.DeviceId();
            var pin=DeskRecovery.Read(file,device) ?? throw new Exception("Missing cashier pin");
            var oldConfig=System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(file))!.AsObject();
            const string oldAddress="ws://127.0.0.1:0/ws";
            oldConfig["serverUrl"]=oldAddress;
            KioskPolicy.WriteAtomic(file,oldConfig);
            DeskRecovery.Remember(file,pin with {Url=oldAddress});
            int calls=0;
            var moving=new WebSocketClientService((saved,ct)=>{
                Interlocked.Increment(ref calls);
                return Task.FromResult(args[1]);
            });
            moving.Start();
            try
            {
                if(!SpinWait.SpinUntil(()=>moving.IsConnected,TimeSpan.FromSeconds(22)))
                    throw new Exception("Failed to reconnect to candidate: "+moving.DeskWarning);
                var reloaded=new WebSocketClientService();
                if(calls!=1 || reloaded.PcNumber!=1 || reloaded.ServerUrl!=args[1] ||
                   DeskRecovery.Read(file,device)?.ServerKey!=pin.ServerKey ||
                   JsonDocument.Parse(File.ReadAllText(file)).RootElement.GetProperty("preserve").GetInt32()!=77)
                    throw new Exception("Discovered server did not survive restart");
                Console.WriteLine("PASS signed cashier move");
            }
            finally { moving.Stop(); }
            return;
        }
        if (args[0] == "recovery")
        {
            static void Check(bool condition,string reason) { if(!condition)throw new Exception(reason); }
            var file=Path.Combine(AppContext.BaseDirectory,"fixture-desk.json");
            var device=DeskRecovery.DeviceId();
            Check(device.Length==64 && DeskRecovery.DeviceId()==device,"Windows identity not stable");
            var desk = DeskRecovery.Load(file,device,out _,out _);
            Check(desk.NumericPcNumber==0 && !File.Exists(file),"Missing configuration claimed PC-01");
            const string good="""{"pcNumber":"PC-05","workstationName":"PC-05","serverUrl":"ws://192.168.10.10:5000/ws","keep":123}""";
            File.WriteAllText(file,good);
            desk=DeskRecovery.Load(file,device,out _,out _);
            using var packet=JsonDocument.Parse(Environment.GetEnvironmentVariable("TEST_DESK")!);
            var root=packet.RootElement;
            var hello=root.GetProperty("receipt");
            var nonce=new string('A',64);
            var peer=new string('B',64);
            var mac="02:00:00:00:00:05";
            var pin=CashierDiscovery.Verify(hello,nonce,peer,desk,mac,null);
            bool Rejects(string challenge,DeskSnapshot? saved)
            {
                try { CashierDiscovery.Verify(hello,challenge,peer,desk,mac,saved);return false; }
                catch(InvalidDataException){return true;}
            }
            Check(Rejects(peer,pin) && Rejects(nonce,pin with {Club=999}) && Rejects(nonce,pin with {ServerKey="other"}),"Wrong cashier accepted");
            var signed=root.GetProperty("reply").GetString()!;
            Check(CashierDiscovery.Accept(pin.ServerKey!,nonce,"192.168.10.25",signed) &&
                  !CashierDiscovery.Accept(pin.ServerKey!,peer,"192.168.10.25",signed) &&
                  !CashierDiscovery.Accept(pin.ServerKey!,nonce,"192.168.10.26",signed),"Discovery verification failed");
            pin=pin with {Device=device};
            DeskRecovery.Remember(file,pin);
            Check(DeskRecovery.Read(file,peer)==null,"Copied backup accepted");
            File.WriteAllText(file,good.Replace("PC-05","PC-01"));
            Check(DeskRecovery.Load(file,device,out _,out _).NumericPcNumber==0,"Conflicting valid identity claimed another desk");
            File.WriteAllText(file,good.Replace("PC-05\",\"serverUrl","PC-01\",\"serverUrl"));
            Check(DeskRecovery.Load(file,device,out _,out var warning).NumericPcNumber==5 && warning=="RESTORED" &&
                File.ReadAllText(file).Contains("123"),"Alias repair lost settings");
            File.WriteAllText(file,"{broken");
            var recovered=DeskRecovery.Load(file,device,out _,out _);
            Check(recovered.NumericPcNumber==5 && recovered.ServerUrl==pin.Url &&
                !File.ReadAllText(file).Contains("emergencyAccess") &&
                Directory.GetFiles(AppContext.BaseDirectory,"fixture-desk.json.damaged-*").Any(f=>File.ReadAllText(f)=="{broken"),"Damaged configuration lost");
            File.Delete(file);
            Check(DeskRecovery.Load(file,device,out _,out _).NumericPcNumber==5,"Missing configuration not restored");
            File.WriteAllText(file,"""{"kioskPolicy":{"clubId":88,"hwid":"other"}}""");
            Check(DeskRecovery.Load(file,device,out _,out _).NumericPcNumber==0,"Reassigned different club");
            File.WriteAllText(file,"{");
            File.WriteAllBytes(file+".desk",new byte[70]);
            Check(DeskRecovery.Load(file,device,out _,out _).NumericPcNumber==0 && File.ReadAllText(file)=="{","Corrupt backup used");
            Console.WriteLine("PASS desk recovery, pin, signed discovery, corrupt backup and cross-club refusal");
            return;
        }
        if (args[0] == "rebind")
        {
            using var grant = JsonDocument.Parse(Environment.GetEnvironmentVariable("TEST_GRANT")!);
            string nonce = Environment.GetEnvironmentVariable("TEST_NONCE")!;
            static void Reject(Action run)
            {
                try { run(); } catch (Exception e) when (e is InvalidDataException or InvalidOperationException) { return; }
                throw new Exception("Accepted wrong workstation grant");
            }
            var envelope = grant.RootElement;
            long started = Environment.TickCount64;
            using var samples = JsonDocument.Parse(Environment.GetEnvironmentVariable("TEST_GRANT_TIMES")!);
            int index = 0;
            foreach (var sample in samples.RootElement.EnumerateArray())
            {
                DeskBinding Parse() => DeskBinding.Verify(sample, nonce, _ => ("192.168.10.15", "02:00:00:00:00:05"), started);
                if (index++ < 4) { if (Parse().Pc != 5) throw new Exception("Clock drift changed desk"); }
                else
                {
                    if (index == 7) System.Threading.Thread.Sleep(40);
                    Reject(() => Parse());
                }
            }
            if (index != 8) throw new Exception("Clock fixtures missing");
            Console.WriteLine("PASS signed server time, client clock drift, expiry, transit time and signature");
            var target = DeskBinding.Verify(envelope, nonce, _ => ("192.168.10.15", "02:00:00:00:00:05"), started);
            Reject(() => DeskBinding.Verify(envelope, nonce, _ => ("192.168.10.15", "02:00:00:00:00:01"), started));
            Reject(() => DeskBinding.Verify(envelope, "other", _ => ("192.168.10.15", "02:00:00:00:00:05"), started));
            target.CheckServer(JsonSerializer.SerializeToElement(new {isOperational=true, clubId=7, hwid="test-hardware"}));
            Reject(() => target.CheckServer(JsonSerializer.SerializeToElement(new {isOperational=true, clubId=1, hwid="test-hardware"})));
            var file = Path.Combine(AppContext.BaseDirectory, "config.json");
            var original = Softech.Security.EmergencyPassword.Configure("""{"pcNumber":"PC-01","workstationName":"PC-01","keep":42}""", "", "fixture-pass", "fixture-pass");
            File.WriteAllText(file, original);
            target.Save(file);
            var restarted = new WebSocketClientService();
            if (restarted.PcNumber != 5 || restarted.ServerUrl != "ws://192.168.10.10:5000/ws" ||
                new EmergencyAccessGuard().Authenticate(file, "fixture-pass") != null ||
                JsonDocument.Parse(File.ReadAllText(file)).RootElement.GetProperty("keep").GetInt32() != 42 ||
                File.ReadAllText(Directory.GetFiles(AppContext.BaseDirectory,"config.json.repair-*.bak").Single()) != original)
                throw new Exception("Relink changed credentials, settings or identity");
            Reject(() => (target with { Club=8 }).Save(file));
            File.WriteAllText(file, "{");
            target.Save(file);
            if (new WebSocketClientService().PcNumber != 5 || new EmergencyAccessGuard().Authenticate(file, "fixture-pass") == null)
                throw new Exception("Damaged file repair must keep kiosk locked");
            File.Delete(file);
            Console.WriteLine("PASS signed rebind");
            return;
        }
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