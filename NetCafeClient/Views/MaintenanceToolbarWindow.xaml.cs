using System;
using System.Windows;
using System.Windows.Forms;

namespace NetCafeClient.Views;

public partial class MaintenanceToolbarWindow : Window
{
    public event Action? OnRelockRequested;
    public event Action? OnSettingsRequested;
    public event Action? OnExitRequested;

    public MaintenanceToolbarWindow()
    {
        InitializeComponent();
        Loaded += MaintenanceToolbarWindow_Loaded;
    }

    private void MaintenanceToolbarWindow_Loaded(object sender, RoutedEventArgs e)
    {
        // Position at top-right of primary screen
        var primary = Screen.PrimaryScreen?.WorkingArea ?? new System.Drawing.Rectangle(0, 0, 1920, 1080);
        Left = primary.Right - ActualWidth - 24;
        Top = primary.Top + 16;
    }

    public void SetPcInfo(int pcNumber)
    {
        TxtPcStatus.Text = pcNumber>0 ? $"PC-{pcNumber:D2} | Qulf vaqtinchalik ochiq" : "Stol sozlanmagan";
    }

    private bool _player;
    internal void UsePlayerMode()
    {
        _player=true;
        BtnRelock.Content="Softech’ga qaytish";
        BtnExit.Content="Klientni yopish";
        BtnExit.ToolTip="O‘rnatish yoki o‘chirishdan oldin";
        BtnSettings.Visibility=Visibility.Collapsed;
        Closing+=(_,e)=>{if(IsVisible&&!Dispatcher.HasShutdownStarted)e.Cancel=true;};
    }

    private void BtnRelock_Click(object sender, RoutedEventArgs e)
    {
        if(!_player)Hide();
        OnRelockRequested?.Invoke();
    }

    private void BtnSettings_Click(object sender, RoutedEventArgs e)
    {
        OnSettingsRequested?.Invoke();
    }

    private void BtnExit_Click(object sender, RoutedEventArgs e)
    {
        if(_player && System.Windows.MessageBox.Show(this,
            "Klient yopiladi va Windows ish stoli ochiq qoladi. Yangilash yoki o‘chirishni tugatgach, Windows hisobidan chiqing. Davom etasizmi?",
            "Texnik xizmat",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
        OnExitRequested?.Invoke();
    }
}
