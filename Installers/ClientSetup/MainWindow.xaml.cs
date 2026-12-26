using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using Microsoft.Win32;
using Softech.Security;

namespace ClientSetup
{
    public partial class MainWindow : Window
    {
        private string installedDirectory = @"C:\SoftechClient";

        public MainWindow()
        {
            InitializeComponent();
            ChkPlayerShell.Checked+=(_,_)=>ShowStartupOptions(false);
            ChkPlayerShell.Unchecked+=(_,_)=>ShowStartupOptions(true);
            LoadDesk();
        }

        private void ShowStartupOptions(bool ordinary)
        {
            ChkDesktopShortcut.Visibility=ChkAutoStart.Visibility=ordinary?Visibility.Visible:Visibility.Collapsed;
        }

        private void LoadDesk()
        {
            TxtServerUrl.Clear();
            TxtWorkstationName.Clear();
            try
            {
                bool existing=PlayerShell.Registered(TxtInstallPath.Text.Trim())!=null;
                ChkPlayerShell.IsEnabled=!existing;
                ChkPlayerShell.IsChecked=existing;
                var current=ClientSetupConfiguration.ReadExisting(PlayerShell.ConfigPath(TxtInstallPath.Text.Trim()));
                if (current==null) return;
                var desk=ClientSetupConfiguration.Previous(current);
                TxtWorkstationName.Text=desk.name;
                TxtServerUrl.Text=desk.server;
            }
            catch { TxtStatus.Text="Eski sozlamani tekshiring. Stol va kassa manzilini tasdiqlang."; }
        }

        private void BtnBrowse_Click(object sender, RoutedEventArgs e)
        {
            var dialog = new OpenFolderDialog
            {
                Title = "Softech Client o'rnatiladigan katalogni tanlang",
                InitialDirectory = @"C:\"
            };

            if (dialog.ShowDialog() == true)
            {
                TxtInstallPath.Text = ClientSetupConfiguration.FromSelectedFolder(dialog.FolderName);
                LoadDesk();
            }
        }

        private async void BtnInstall_Click(object sender, RoutedEventArgs e)
        {
            string targetDir = TxtInstallPath.Text.Trim();
            string serverUrl = TxtServerUrl.Text.Trim();
            string wsName = TxtWorkstationName.Text.Trim();

            if (string.IsNullOrWhiteSpace(targetDir) || string.IsNullOrWhiteSpace(serverUrl) || string.IsNullOrWhiteSpace(wsName))
            {
                MessageBox.Show("Iltimos, barcha maydonlarni to'ldiring.", "Ogohlantirish", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            string? playerSid=null;
            string mergedConfiguration;
            string? original;
            string configPath = Path.Combine(targetDir, "config.json");
            try
            {
                var registered=PlayerShell.Registered(targetDir);
                if(registered!=null)configPath=PlayerShell.ConfigPath(targetDir);
                if(ChkPlayerShell.IsChecked==true || registered!=null)
                {
                    var player=PlayerAccount.Identify(targetDir);
                    if(registered!=null&&registered!=player.sid)throw new IOException("Avvalgi o‘yinchi hisobida qayta oching.");
                    if(MessageBox.Show($"Faqat {player.name} hisobida kirish oynasi Softech bo‘ladi. Boshqa Windows hisoblari o‘zgarmaydi. O‘yinchi hisobiga qayta kirish kerak. Davom etasizmi?",
                        "Softech Shell",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
                    if(registered==null && Directory.Exists(Path.GetDirectoryName(PlayerShell.DataFile(targetDir))))
                        throw new IOException("Ushbu papkada eski o‘yinchi ma’lumotlari bor. Zaxira nusxasini saqlab, yangi papka tanlang.");
                    playerSid=player.sid;
                }
                original = ClientSetupConfiguration.ReadExisting(configPath);
                if (original!=null)
                {
                    var prior=ClientSetupConfiguration.Previous(original);
                    if (!string.Equals(prior.name,wsName,StringComparison.OrdinalIgnoreCase) &&
                        MessageBox.Show($"Stol nomi {prior.name} dan {wsName} ga o‘zgaradi. Tasdiqlaysizmi?",
                            "Stolni tekshiring",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)!=MessageBoxResult.Yes) return;
                }
                mergedConfiguration = ClientSetupConfiguration.Merge(original, serverUrl, wsName);
                mergedConfiguration = Softech.Security.EmergencyPassword.Configure(mergedConfiguration,
                    TxtCurrentEmergencyPassword.Password, TxtEmergencyPassword.Password, TxtEmergencyPasswordConfirm.Password);
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message, "Sozlamani tekshiring", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            installedDirectory = targetDir;
            BtnInstall.IsEnabled = false;
            BtnBrowse.IsEnabled = false;
            PbProgress.Visibility = Visibility.Visible;
            PbProgress.IsIndeterminate = true;
            TxtStatus.Text = "Client fayllari ajratilmoqda va sozlanmoqda...";

            bool createDesktopShortcut = playerSid==null && ChkDesktopShortcut.IsChecked == true;
            bool enableAutoStart = ChkAutoStart.IsChecked == true;

            try
            {
                await Task.Run(() =>
                {
                    if (!Directory.Exists(targetDir))
                    {
                        Directory.CreateDirectory(targetDir);
                    }

                    // A live player session must be closed by the operator, never by Setup.
                    if(playerSid!=null && Process.GetProcessesByName("NetCafeClient").Length!=0)
                        throw new IOException("Avval seansni tugating. Texnik xizmatda «Klientni yopish»ni bosing va qayta urining.");
                    if(playerSid==null)
                    foreach (var proc in Process.GetProcessesByName("NetCafeClient"))
                    {
                        try
                        {
                            string boundary = Path.GetFullPath(targetDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                            if (!(proc.MainModule?.FileName?.StartsWith(boundary, StringComparison.OrdinalIgnoreCase) ?? false)) continue;
                            File.WriteAllText(Path.Combine(targetDir, ".graceful_exit"), "bootstrap upgrade");
                            proc.Kill();
                            proc.WaitForExit(3000);
                        }
                        catch { }
                    }

                    // The release payload must not contain per-machine settings.
                    var assembly = Assembly.GetExecutingAssembly();
                    using (Stream? resourceStream = assembly.GetManifestResourceStream("payload.zip"))
                    {
                        if (resourceStream == null)
                        {
                            throw new Exception("O'rnatuvchi ichidan 'payload.zip' resursi topilmadi!");
                        }

                        string tempZipPath = Path.Combine(Path.GetTempPath(), $"softech_client_{Guid.NewGuid():N}.zip");
                        try
                        {
                            using (var fileStream = new FileStream(tempZipPath, FileMode.Create, FileAccess.Write))
                            {
                                resourceStream.CopyTo(fileStream);
                            }

                            using var archive = ZipFile.OpenRead(tempZipPath);
                            foreach (var entry in archive.Entries)
                                if (entry.Name.Equals("config.json", StringComparison.OrdinalIgnoreCase))
                                    throw new InvalidDataException("Paketda lokal config.json bor.");
                            archive.ExtractToDirectory(targetDir, overwriteFiles: true);
                        }
                        finally
                        {
                            if (File.Exists(tempZipPath))
                            {
                                try { File.Delete(tempZipPath); } catch { }
                            }
                        }
                    }

                    if(playerSid==null)ClientSetupConfiguration.SaveVerified(configPath, original, mergedConfiguration);

                    // Shortcuts
                    string exePath = Path.Combine(targetDir, "NetCafeClient.exe");

                    if (createDesktopShortcut)
                    {
                        string desktopPath = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                        CreateShortcut(
                            shortcutPath: Path.Combine(desktopPath, "Softech Client Kiosk.lnk"),
                            targetPath: exePath,
                            workingDir: targetDir,
                            description: "Softech Game Club Client Kiosk");
                    }

                    if(playerSid==null)ClientAutoStart.Configure(targetDir, enableAutoStart);
                    Softech.Updates.UninstallRegistration.Install(targetDir, server: false);
                    if(playerSid!=null)
                    {
                        if(PlayerAccount.Identify(targetDir).sid!=playerSid)throw new IOException("Windows hisobi o‘zgardi.");
                        bool first=PlayerShell.Registered(targetDir)==null;
                        PlayerAccount.SaveData(targetDir,playerSid,configPath,original,mergedConfiguration);
                        try{PlayerShell.Enroll(targetDir,playerSid);}
                        catch
                        {
                            // Keep the verified data for recovery. Never overwrite an existing profile.
                            if(first && PlayerShell.Registered(targetDir)==null){
                                var data=Path.GetDirectoryName(PlayerShell.DataFile(targetDir))!;
                                Directory.Move(data,Path.Combine(targetDir,"PlayerData-backup-"+Guid.NewGuid().ToString("N")));
                            }
                            throw;
                        }
                    }
                });

                PbProgress.IsIndeterminate = false;
                PbProgress.Value = 100;
                TxtStatus.Text = $"✅ {wsName} muvaffaqiyatli o'rnatildi va {serverUrl} manziliga sozlandi!";
                TxtStatus.Foreground = System.Windows.Media.Brushes.LightGreen;

                BtnStartClient.Visibility = playerSid==null?Visibility.Visible:Visibility.Collapsed;
                if(playerSid!=null)TxtStatus.Text="Softech tayyor. O‘yinchi Windows hisobidan chiqib, qayta kiring. Kassa menejeri rejimni tanlaydi.";
                BtnInstall.Content = "Qayta Sozlash";
                TxtCurrentEmergencyPassword.Clear();
                TxtEmergencyPassword.Clear();
                TxtEmergencyPasswordConfirm.Clear();
            }
            catch (Exception ex)
            {
                PbProgress.Visibility = Visibility.Collapsed;
                TxtStatus.Text = $"❌ O'rnatishda xatolik: {ex.Message}";
                TxtStatus.Foreground = System.Windows.Media.Brushes.Tomato;
                MessageBox.Show($"O'rnatishda xatolik yuz berdi:\n{ex.Message}", "Xatolik", MessageBoxButton.OK, MessageBoxImage.Error);
            }
            finally
            {
                BtnInstall.IsEnabled = true;
                BtnBrowse.IsEnabled = true;
            }
        }

        private static void CreateShortcut(string shortcutPath, string targetPath, string workingDir, string description)
        {
            try
            {
                Type? shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType != null)
                {
                    dynamic? shell = Activator.CreateInstance(shellType);
                    if (shell != null)
                    {
                        dynamic shortcut = shell.CreateShortcut(shortcutPath);
                        shortcut.TargetPath = targetPath;
                        shortcut.WorkingDirectory = workingDir;
                        shortcut.Description = description;
                        shortcut.Save();
                    }
                }
            }
            catch { }
        }

        private void BtnStartClient_Click(object sender, RoutedEventArgs e)
        {
            try
            {
                string exePath = Path.Combine(installedDirectory, "NetCafeClient.exe");
                if (File.Exists(exePath))
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = exePath,
                        WorkingDirectory = installedDirectory,
                        UseShellExecute = true
                    });
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show($"Client dasturini ishga tushirib bo'lmadi: {ex.Message}", "Xatolik", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }

        private void BtnClose_Click(object sender, RoutedEventArgs e)
        {
            Close();
        }
    }
}
