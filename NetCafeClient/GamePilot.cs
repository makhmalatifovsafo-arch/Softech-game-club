using System.Diagnostics;
using System.Text.Json;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using NetCafeClient.Services.Games;
using NetCafeClient.Views;

namespace NetCafeClient;

public sealed record GameMenuPolicy(bool Enabled,long Revision,string[] Folders)
{
    internal static readonly GameMenuPolicy Off=new(false,0,Array.Empty<string>());
    public bool Confirmed { get; private init; }
    public static GameMenuPolicy Read(JsonElement config)
    {
        if(config.ValueKind!=JsonValueKind.Object||!config.TryGetProperty("gameMenu",out var policy)||
           policy.ValueKind!=JsonValueKind.Object||!policy.TryGetProperty("enabled",out var enabled)||
           enabled.ValueKind is not (JsonValueKind.True or JsonValueKind.False)||
           !policy.TryGetProperty("revision",out var rev)||rev.ValueKind!=JsonValueKind.Number||
           !rev.TryGetInt64(out var revision)||revision<0||(enabled.GetBoolean()&&revision==0)||
           !policy.TryGetProperty("folders",out var roots)||roots.ValueKind!=JsonValueKind.Array||
           roots.GetArrayLength()>8)return Off;
        var folders=new List<string>();
        foreach(var item in roots.EnumerateArray())
        {
            if(item.ValueKind!=JsonValueKind.String)return Off;
            var path=item.GetString()!;
            if(path.Length<4||path.Length>180||!char.IsAsciiLetter(path[0])||path[1]!=':'||path[2]!='\\'||
                path[3..].Split('\\').Any(part=>part.Length==0||part!=part.Trim()||part.EndsWith('.')||part.IndexOfAny(Path.GetInvalidFileNameChars())>=0)||
                System.Text.RegularExpressions.Regex.IsMatch(path[3..],@"^(windows|users|programdata|program files( \(x86\))?|softechclient|softechserver)(\\|$)|\.(exe|bat|cmd|ps1|msi|com|lnk)$",System.Text.RegularExpressions.RegexOptions.IgnoreCase))return Off;
            folders.Add(path);
        }
        return new(enabled.GetBoolean(),revision,folders.ToArray()){Confirmed=true};
    }
}

public static class GameStart
{
    // Games run as the standard player. Starting Explorer here would also start the desktop.
    public static bool Request(ClubTitle game,Func<bool> active) =>
        ClubLibrary.TryPlay(game,active,target=>{
            if(!PlayerDesktop.StandardAccount||!PlayerDesktop.Enrolled||PlayerDesktop.DesktopVisible)
                throw new InvalidOperationException();
            bool steam=target.StartsWith("steam://rungameid/",StringComparison.Ordinal);
            if(!steam && (!Path.IsPathFullyQualified(target)||!File.Exists(target)||
                !target.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)))throw new InvalidOperationException();
            var start=new ProcessStartInfo(target){UseShellExecute=steam};
            if(!steam)start.WorkingDirectory=Path.GetDirectoryName(target)!;
            using var process=Process.Start(start);
            if(process==null&&!steam)throw new InvalidOperationException();
        });
}

public partial class LockWindow
{
    private GameLibraryView? _menu;
    private System.Windows.Controls.Button? _back;
    private bool _loginOpen;
    private bool _showGames;
    internal void ShowGameMenu(bool enabled)
    {
        _showGames=enabled;
        if(!enabled)_loginOpen=false;
        RefreshMenu();
    }

    internal void AttachMenu(GameLibraryView menu)
    {
        _menu=menu;
        _back=new System.Windows.Controls.Button{Content="‹   O‘yinlar",Foreground=System.Windows.Media.Brushes.White,
            Background=new SolidColorBrush(System.Windows.Media.Color.FromRgb(26,34,43)),Padding=new Thickness(18,10,18,10),
            VerticalAlignment=VerticalAlignment.Bottom,HorizontalAlignment=System.Windows.HorizontalAlignment.Left,Margin=new Thickness(24)};
        var pos=RootGrid.Children.IndexOf(AdminModalOverlay);
        RootGrid.Children.Insert(pos,_back);
        RootGrid.Children.Insert(pos,menu);
        menu.Login+=()=>{_loginOpen=true;RefreshMenu();TxtPhone.Focus();};
        _back.Click+=(_,_)=>{if(!_licenseLocked&&!_bookingReserved&&BtnLogin.IsEnabled){ResetFields();OpenLibrary();}};
        RefreshMenu();
    }
    internal void OpenLibrary(){_loginOpen=false;RefreshMenu();}
    private void RefreshMenu()
    {
        if(_menu==null||_back==null)return;
        var normal=_showGames&&_loginReady&&!_licenseLocked&&!_bookingReserved;
        _menu.Visibility=normal&&!_loginOpen?Visibility.Visible:Visibility.Collapsed;
        _back.Visibility=normal&&_loginOpen?Visibility.Visible:Visibility.Collapsed;
        // The underlying password/phone fields must not capture keyboard focus.
        var pos=RootGrid.Children.IndexOf(_menu);
        for(int i=0;i<pos;i++)RootGrid.Children[i].IsEnabled=_menu.Visibility!=Visibility.Visible;
    }
}

public partial class App
{
    private GameMenuPolicy _desiredMenu=GameMenuPolicy.Off,_currentMenu=GameMenuPolicy.Off;
    private void ReceiveGameMenu(GameMenuPolicy next)
    {
        // LAN configuration cannot enroll a Windows account or replace RunPad.
        if(!next.Confirmed&&PlayerDesktop.Enrolled){
            _lockWindow?.ShowError("Kassa rejimni tasdiqlamadi. Kassa versiyasi va sozlamalarini tekshiring.");
            return;
        }
        _desiredMenu=IsDevMode||PlayerDesktop.Enrolled?next:GameMenuPolicy.Off;
        ApplyGameMenu();
    }
    private void ApplyGameMenu()
    {
        if(_isSessionActive||_isMaintenance||_lockWindow==null||_timeWidget==null)return;
        if(_desiredMenu.Enabled&&!IsDevMode&&PlayerDesktop.State!="ready"){
            _lockWindow.ShowGameMenu(false);
            _lockWindow.ShowError("Shell uchun o‘yinchi Windows hisobiga qayta kiring.");
            return;
        }
        if(
           (_currentMenu.Enabled==_desiredMenu.Enabled&&_currentMenu.Revision==_desiredMenu.Revision&&
            _currentMenu.Folders.SequenceEqual(_desiredMenu.Folders)))return;
        try
        {
            if(_desiredMenu.Enabled&&_stage==null)AttachGamePilot();
            _lobby?.ConfigureCatalog(_desiredMenu);
            _library?.ConfigureCatalog(_desiredMenu);
            _lockWindow.ShowGameMenu(_desiredMenu.Enabled);
            _timeWidget.LibraryHost=_desiredMenu.Enabled?_stage:null;
            _currentMenu=_desiredMenu;
            RefreshGameState();
        }
        catch(Exception ex)
        {
            _currentMenu=GameMenuPolicy.Off;
            _lockWindow.ShowError("O‘yinlar oynasini ochib bo‘lmadi. Administratorga murojaat qiling.");
            _lockWindow.ShowGameMenu(false);
            _timeWidget.LibraryHost=null;
            System.Diagnostics.Trace.TraceWarning("Game menu: "+ex.Message);
        }
    }

    private GameLibraryView? _lobby,_library;
    private Window? _stage;
    private BarShopWindow? _shop;
    private double _funds;
    private long _lastGameStart;
    private void AttachGamePilot()
    {
        _lobby=new GameLibraryView();
        _library=new GameLibraryView();
        _lockWindow!.AttachMenu(_lobby);
        _stage=new Window{Content=_library,WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,
            WindowState=WindowState.Maximized,Title="Softech · O‘yinlar",Background=System.Windows.Media.Brushes.Black};
        _stage.Closing+=(_,e)=>{if(_isSessionActive&&!IsDevMode)e.Cancel=true;};
        _wsService!.OnHelpStatus+=state=>Dispatcher.InvokeAsync(()=>CurrentGames().Notice(state switch{
            "accepted"=>"Administrator chaqiruvni qabul qildi.",
            "waiting"=>"Chaqiruv kassa navbatida. Administrator javobini kuting.",
            "slow"=>"Biroz kuting va qayta urinib ko‘ring.",
            _=>"Chaqiruv qabul qilinmadi. Kassaga murojaat qiling."}));
        _library.Help+=RequestHelp;_lobby.Help+=RequestHelp;
        _library.Order+=()=>{
            if(!_isSessionActive||!_wsService.IsConnected){_library.Notice("Kassa bilan aloqani tekshiring.");return;}
            if(_shop!=null){_shop.Activate();return;}
            _shop=new BarShopWindow(_wsService,_wsService.PcNumber,_timeWidget!.MemberName??"Mehmon",_funds,_timeWidget.MemberName!=null){Owner=_stage};
            _shop.Closed+=(_,_)=>_shop=null;
            _shop.Show();
        };
        _library.Profile+=()=>{
            if(!_isSessionActive)return;
            if(_timeWidget!.MemberName==null){_library.Notice("Mehmon seansi. Shaxsiy hisobga kirilmagan.");return;}
            _timeWidget.ShowAccount();
        };
        _timeWidget!.SessionDisplay+=_library.SessionLine;
        _library.Finish+=_timeWidget.RequestEnd;
        _timeWidget!.Renamed+=name=>_library.UpdateAccount(name,_funds);
        _library.Launch+=game=>{
            if(Environment.TickCount64-_lastGameStart<2500)return;
            try
            {
                if(GameStart.Request(game,()=>_isSessionActive&&!_isMaintenance&&_stage.IsVisible)){
                    _lastGameStart=Environment.TickCount64;_library.Notice(game.Name+" ishga tushirilmoqda…");return;
                }
            }
            catch(Exception){}
            _library.Notice("O‘yinni ochib bo‘lmadi. Kutubxonani yangilang.");
        };
        RefreshGameState();
    }
    private GameLibraryView CurrentGames()=>_isSessionActive?_library!:_lobby!;
    private async void RequestHelp()
    {
        if(_wsService==null||!_wsService.IsConnected||!await _wsService.SendRawAsync(new{type="CLIENT_HELP"}))
            CurrentGames().Notice("Chaqiruv yuborilmadi. Kassa bilan aloqa yo‘q.");
    }
    private void RefreshGameState()
    {
        if(_library==null||_wsService==null)return;
        CurrentGames().SetState(_wsService.PcNumber,_isSessionActive,_wsService.IsConnected,
            _isSessionActive?_timeWidget?.MemberName:null,_funds);
    }
    private void PresentLibrary(double? funds)
    {
        if(!_currentMenu.Enabled||_stage==null||!_isSessionActive||_isMaintenance)return;
        _funds=funds??0;
        RefreshGameState();
        if(!_stage.IsVisible)
        {
            _library!.ResumeSelection(_lobby?.SelectedKey);
            _stage.WindowState=WindowState.Maximized;
            _stage.Show();_stage.Activate();
        }
        if(!IsDevMode)LockWindow.HideWindowsTaskbar();
    }
    private void HideLibrary()
    {
        if(_stage==null||!_currentMenu.Enabled)return;
        if(_stage.IsVisible)_lobby?.ResetBrowsing();
        _shop?.Close();_stage.Hide();_funds=0;
        _library!.SetState(0,false,false);
        _lockWindow!.OpenLibrary();RefreshGameState();
    }
}
