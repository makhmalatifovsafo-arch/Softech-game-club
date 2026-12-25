using System.Windows;
using System.IO;

namespace Softech.Remove;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        try
        {
            if (e.Args.Length != 0) throw new InvalidOperationException("O‘chirish faqat tasdiqlash oynasi orqali bajariladi.");
            var package = Installation.Read(AppContext.BaseDirectory);
            MainWindow = new Wizard(package);
            MainWindow.Show();
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Softech • O‘chirish", MessageBoxButton.OK, MessageBoxImage.Warning);
            Shutdown(1);
        }
    }
}
