using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using NetCafeClient.Services.Games;
using Button=System.Windows.Controls.Button;
using Brushes=System.Windows.Media.Brushes;
using Color=System.Windows.Media.Color;
using HorizontalAlignment=System.Windows.HorizontalAlignment;
using Image=System.Windows.Controls.Image;
using KeyEventArgs=System.Windows.Input.KeyEventArgs;

namespace NetCafeClient.Views;

public partial class GameLibraryView : System.Windows.Controls.UserControl
{
    public event Action? Login,Order,Help,Profile,Quit;
    public event Action? Finish;
    private readonly HashSet<string> customRoots=new(StringComparer.OrdinalIgnoreCase);
    private void FolderClick(object s,RoutedEventArgs e)
    {
        if(!preview)return;
        var picker=new Microsoft.Win32.OpenFolderDialog{Title="O‘yin papkasini yoki o‘yinlar joylashgan papkani tanlang"};
        if(picker.ShowDialog()!=true)return;
        var dir=picker.FolderName;
        if(!System.IO.Path.IsPathFullyQualified(dir)||dir.Length<=3||dir[1]!=':'||
           new System.IO.DriveInfo(dir.Substring(0,3)).DriveType!=System.IO.DriveType.Fixed)
        {Notice("Mahalliy diskdagi o‘yinlar papkasini tanlang.");return;}
        customRoots.Add(dir);StartScan();
    }
    private void EndClick(object s,RoutedEventArgs e){if(active)Finish?.Invoke();}
    public void SessionLine(string text,bool close)
    {
        Details.Text=active?text:"";End.Visibility=When(active&&close);
    }
    private void HeroSize(object s,SizeChangedEventArgs e)=>Hero.Clip=new RectangleGeometry(new Rect(e.NewSize),20,20);
    public event Action<ClubTitle>? Launch;
    private readonly List<ClubTitle> games=new();
    private readonly HashSet<string> stars=new();
    private readonly DispatcherTimer clock=new(){Interval=TimeSpan.FromSeconds(1)};
    private readonly DispatcherTimer toastTimer=new(){Interval=TimeSpan.FromSeconds(5)};
    private CancellationTokenSource? scan;
    private ClubTitle? selected;
    private int artVersion;
    private string? scene;
    private readonly Dictionary<string,Border> covers=new(StringComparer.OrdinalIgnoreCase);
    private string? pendingSelection;
    internal string? SelectedKey=>compact?null:selected?.Key;
    internal void ResumeSelection(string? key)
    {
        pendingSelection=key;
        if(games.Count==0)return;
        ApplySelection();
        RenderList();
    }
    private void ApplySelection()
    {
        if(pendingSelection==null)return;
        var match=games.FirstOrDefault(g=>g.Key==pendingSelection);
        pendingSelection=null;
        if(match!=null){compact=false;Select(match);}
    }
    internal void ResetBrowsing()
    {
        pendingSelection=null;
        category=All;onlyStars=false;stars.Clear();
        Toast.Visibility=Visibility.Collapsed;toastTimer.Stop();
        compact=games.Count>=12;
        Search.Clear();Scroller.ScrollToTop();
        Select(games.FirstOrDefault());RenderList();
    }
    private bool active,onlyStars,preview;
    private bool samples,compact;
    private const string All="Barchasi";
    private string category=All;
    private ClubTitle[] visibleGames=Array.Empty<ClubTitle>();
    private void ToggleSample(object s,RoutedEventArgs e)
    {
        if(!preview)return;
        samples=!samples;
        Sample.Content=samples?"Mening o‘yinlarim":"20 ta o‘yin";
        Sample.ToolTip=samples?"O‘rnatilgan o‘yinlarga qaytish":"Namunaviy katalogni ko‘rish";
        Folders.Visibility=When(!samples);
        category=All;onlyStars=false;Search.Clear();Scroller.ScrollToTop();
        ShowGames(Array.Empty<ClubTitle>());
        StartScan();
    }
    private void ChangeLayout(object s,RoutedEventArgs e)
    {
        compact=!compact;
        RenderList();Scroller.ScrollToTop();
    }
    private string? user;
    private int desk;
    private double balance;
    private double lastWidth;
    private static SolidColorBrush Ink(byte r,byte g,byte b)=>new(Color.FromRgb(r,g,b));
    private static Visibility When(bool on)=>on?Visibility.Visible:Visibility.Collapsed;
    public GameLibraryView()
    {
        InitializeComponent();
        clock.Tick+=(_,_)=>Clock.Text=DateTime.Now.ToString("HH:mm");
        toastTimer.Tick+=(_,_)=>{Toast.Visibility=Visibility.Collapsed;toastTimer.Stop();};
        Loaded+=(_,_)=>{
            Clock.Text=DateTime.Now.ToString("HH:mm");clock.Start();
            if(catalogEnabled&&scan==null&&games.Count==0&&IsVisible)StartScan();
        };
        Unloaded+=(_,_)=>{clock.Stop();toastTimer.Stop();scan?.Cancel();scan=null;};
        IsVisibleChanged+=(_,_)=>{
            if(IsVisible&&IsLoaded&&catalogEnabled&&scan==null&&games.Count==0)StartScan();
        };
        SizeChanged+=(_,_)=>Layout();
        Scroller.SizeChanged+=(_,_)=>Layout();
    }
    public void SetState(int pc,bool running,bool online,string? member=null,double funds=0,bool demo=false)
    {
        bool changed=Status.Text.Length==0||active!=running||preview!=demo||desk!=pc;
        bool ended=active&&!running;
        desk=pc;active=running;preview=demo;
        if(ended)ResetBrowsing();
        Desk.Text=pc>0?$"PC-{pc:D2}":"PC";
        ExitPreview.Visibility=When(demo);
        Folders.Visibility=When(demo&&!samples);
        Sample.Visibility=When(demo);
        if(!running)SessionLine("",false);
        Status.Text=demo?(running?"SINOV   /   Seans ochiq":"SINOV   /   Kassa ulanmagan"):
            (online?"Kassa ulangan":"Kassa bilan aloqa yo‘q")+(running?"   /   Faol seans":"   /   Seans yopiq");
        Dot.Fill=online||demo?(System.Windows.Media.Brush)Resources["Accent"]:Brushes.Orange;
        UpdateAccount(member,funds);
        if(changed&&!ended)Select(selected);
    }
    public void UpdateAccount(string? member,double funds)
    {
        user=member;balance=funds;
        AccountLabel.Text=!active?(preview?"Sinov seansi":"Hisobga kirish"):
            member==null?"Mehmon":$"{member}  ·  {funds:N0} so‘m";
        Account.ToolTip=AccountLabel.Text;
    }
    public void Notice(string text)
    {
        Message.Text=text;Toast.Visibility=Visibility.Visible;toastTimer.Stop();toastTimer.Start();
    }
    private void Layout()
    {
        if(ActualWidth<=0)return;
        var pad=ActualWidth<980?18:Math.Min(68,ActualWidth*.036);
        CanvasGrid.Margin=new Thickness(pad,0,pad,0);
        var w=Math.Max(280,ActualWidth-2*pad);
        var h=Math.Clamp(ActualHeight*.325,205,380);
        Hero.Height=h;
        Feature.Width=w*.61;Feature.Margin=new Thickness(Math.Max(20,w*.036),0,0,0);
        Title.FontSize=Math.Clamp(w*.039,29,h*.17);
        Search.Width=w<850?110:196;
        FilterText.Visibility=When(w>=830);Desk.Visibility=When(w>820);
        Wordmark.Visibility=When(w>=880);
        AccountLabel.MaxWidth=w>=880&&w<940?145:180;
        CanvasGrid.RowDefinitions[0].Height=new GridLength(h<250?64:80);
        if(Math.Abs(lastWidth-w)>1||lastHeight!=ActualHeight){lastWidth=w;lastHeight=ActualHeight;RenderList();}
    }
    private double lastHeight;
    private bool catalogEnabled=true;
    internal void ConfigureCatalog(GameMenuPolicy policy)
    {
        catalogEnabled=policy.Enabled;
        scan?.Cancel();scan=null;Refresh.IsEnabled=true;
        customRoots.Clear();
        foreach(var path in policy.Folders)customRoots.Add(path);
        ShowGames(Array.Empty<ClubTitle>());
        if(catalogEnabled&&IsLoaded&&IsVisible)StartScan();
    }
    private static bool IsGameFolder(string folder)
    {
        try
        {
            if(new System.IO.DriveInfo(folder[..3]).DriveType!=System.IO.DriveType.Fixed)return false;
            for(var dir=new System.IO.DirectoryInfo(folder);dir!=null;dir=dir.Parent)
                if(!dir.Exists||(dir.Attributes&System.IO.FileAttributes.ReparsePoint)!=0)return false;
            return true;
        }
        catch{return false;}
    }
    private async void StartScan()
    {
        if(!catalogEnabled)return;
        scan?.Cancel();var source=scan=new CancellationTokenSource();
        Refresh.IsEnabled=false;
        Empty.Text="O‘yinlar qidirilmoqda…";
        try
        {
            var extra=customRoots.ToArray();
            var found=samples?ClubLibrary.Samples():await Task.Run(()=>{
                var list=ClubLibrary.Discover().ToList();
                LocalGames.Add(list,extra.Where(IsGameFolder),true);
                return list;
            });
            if(source.IsCancellationRequested)return;
            ShowGames(found);
            await Task.Run(()=>Parallel.ForEachAsync(found,new ParallelOptions{MaxDegreeOfParallelism=2,CancellationToken=source.Token},async (game,ct)=>{
                if(game.Cover!=null)return;
                var next=await GameCovers.Fill(game,ct);
                if(next.Cover==null)return;
                await Dispatcher.InvokeAsync(()=>{
                    if(ct.IsCancellationRequested)return;
                    var index=games.IndexOf(game);if(index<0)return;
                    ApplyCover(index,next);
                });
            }));
        }
        catch(OperationCanceledException){}
        catch(Exception){if(!source.IsCancellationRequested)Notice("Kutubxonani o‘qib bo‘lmadi. Qayta qidiring.");}
        finally{if(scan==source){Refresh.IsEnabled=true;scan=null;}source.Dispose();}
    }
    private void ApplyCover(int index,ClubTitle next)
    {
        var original=games[index];
        games[index]=next;
        var position=Array.IndexOf(visibleGames,original);
        if(position<0)return;
        visibleGames[position]=next;
        if(covers.TryGetValue(next.Key,out var art))
        {
            art.Child=null;
            art.Background=new ImageBrush(next.Cover){Stretch=Stretch.UniformToFill};
            ((Button)Cards.Children[position]).Tag=next;
        }
        if(ReferenceEquals(selected,original))Select(next);
    }
    public void ShowGames(IEnumerable<ClubTitle> found)
    {
        games.Clear();games.AddRange(found);compact=games.Count>=12;
        ApplySelection();
        BuildCategories();
        RenderList();
    }
    private void BuildCategories()
    {
        Categories.Children.Clear();
        var counts=games.GroupBy(g=>g.Category).ToDictionary(g=>g.Key,g=>g.Count());
        if(!counts.ContainsKey(category))category=All;
        Categories.Visibility=When(games.Count>0);
        if(games.Count==0)return;
        string[] order={"Shuter","Strategiya","Bolalar uchun","Poyga","Sport","Sarguzasht","RPG","Simulyator","Jang","Jamoaviy"};
        var labels=order.Where(counts.ContainsKey).Concat(counts.Keys.Except(order).OrderBy(x=>x)).Prepend(All);
        foreach(var label in labels)
        {
            int count=label==All?games.Count:counts[label];
            var line=new StackPanel{Orientation=System.Windows.Controls.Orientation.Horizontal};
            line.Children.Add(new TextBlock{Text=label});
            line.Children.Add(new TextBlock{Text=count.ToString(),Opacity=.75,Margin=new Thickness(7,0,0,0)});
            var tab=new Button{Tag=label,Content=line,FontSize=13,Height=33,Margin=new Thickness(0,0,7,10),Padding=new Thickness(10,0,10,0)};
            System.Windows.Automation.AutomationProperties.SetName(tab,$"{label}, {count} ta o‘yin");
            tab.Click+=(_,_)=>{category=label;RenderList();Scroller.ScrollToTop();};
            Categories.Children.Add(tab);
        }
    }
    private async void Select(ClubTitle? game)
    {
        bool sameScene=scene!=null&&scene==game?.Scene&&selected?.Key==game?.Key;
        selected=game;
        Title.Text=game?.Name??"O‘yinlar";
        Genre.Text=game==null?"SOFTECH":(samples?"NAMUNA":game.Platform.ToUpperInvariant())+"   /   "+game.Genre.ToUpperInvariant();
        Hint.Text=active?(game!=null?"O‘ynash uchun o‘yinni tanlang.":"Kutubxonani yangilang."):
            preview?"Sinov seansini ochib, menyuni tekshiring.":"Hisobingizga kiring yoki kassadan seans oching.";
        PlayLabel.Text=active?"O‘ynash":preview?"Sinovni boshlash":"Hisobga kirish";
        if(samples){Hint.Text="Namuna katalogi. Bu yerda o‘yinlar ishga tushmaydi.";PlayLabel.Text="Barcha o‘yinlar";}
        Favorite.Visibility=When(game!=null);Paging.Visibility=When(visibleGames.Length>1);
        Play.IsEnabled=!active||game!=null;
        bool saved=game!=null&&stars.Contains(game.Key);
        Star.Text=saved?"\uE735":"\uE734";Star.Foreground=saved?(System.Windows.Media.Brush)Resources["Accent"]:Brushes.White;
        Favorite.ToolTip=saved?"Saralanganlardan olish":"Saralanganlarga qo‘shish";
        if(sameScene)return;
        var version=++artVersion;
        scene=game?.Scene;
        Backdrop.Source=game?.Cover;
        if(game?.Scene!=null)
        {
            var art=await Task.Run(()=>ClubLibrary.Image(game.Scene,1560));
            if(!Dispatcher.HasShutdownStarted)
                await Dispatcher.InvokeAsync(()=>{if(version==artVersion&&art!=null)Backdrop.Source=art;});
        }
    }
    private void RenderList()
    {
        if(Cards==null)return;
        var w=Math.Max(260,lastWidth-(games.Count>2?12:0));
        var query=Search.Text.Trim();
        var filtered=visibleGames=games.Where(g=>(category==All||g.Category==category)&&
            (!onlyStars||stars.Contains(g.Key))&&g.Name.Contains(query,StringComparison.CurrentCultureIgnoreCase)).ToArray();
        var choice=filtered.FirstOrDefault(g=>g.Key==selected?.Key)??filtered.FirstOrDefault();
        if(!ReferenceEquals(choice,selected))Select(choice);
        Paging.Visibility=When(filtered.Length>1);
        foreach(Button tab in Categories.Children)
        {
            var current=(string)tab.Tag==category;
            tab.Foreground=current?Ink(17,23,8):Ink(211,218,229);
            tab.Background=current?(System.Windows.Media.Brush)Resources["Accent"]:Ink(26,30,38);
        }
        Categories.Measure(new System.Windows.Size(w,double.PositiveInfinity));
        Count.Text=filtered.Length.ToString();Section.Text=onlyStars?"Saralangan":samples?"Namuna o‘yinlar":"Barcha o‘yinlar";
        Hero.Visibility=When(!compact);
        GridMode.Visibility=When(games.Count>2);
        LayoutGlyph.Text=compact?"\uE8A1":"\uECA5";
        GridMode.ToolTip=compact?"Katta muqova":"Ixcham ko‘rinish";
        LibraryToolbar.Margin=compact?new Thickness(0,4,0,13):new Thickness(0,23,0,16);
        Filter.Foreground=onlyStars?(System.Windows.Media.Brush)Resources["Accent"]:Brushes.White;
        Empty.Text=filtered.Length>0?"":games.Count==0?"O‘yin topilmadi. Steam yoki Games papkasini tekshiring.":onlyStars&&stars.Count==0?"O‘yinni tanlang va yulduzchani bosing.":"Mos o‘yin topilmadi.";
        covers.Clear();Cards.Children.Clear();
        Empty.Visibility=When(filtered.Length==0);
        int cols=Math.Clamp((int)(w/266),2,6);
        if(filtered.Length==2)cols=2;
        else if(filtered.Length>2)cols=Math.Min(cols,filtered.Length);
        if(compact)cols=filtered.Length<=3?Math.Max(2,filtered.Length):Math.Clamp((int)(w/181),3,5);
        var width=Math.Floor((w+12)/cols)-15;
        var rowHeight=Math.Floor((ActualHeight-CanvasGrid.RowDefinitions[0].Height.Value-45-64-Categories.DesiredSize.Height)/4);
        var labelHeight=compact?(width<260?34:40):55;
        var imageHeight=compact&&filtered.Length<=3?Math.Clamp(width*.466,95,Math.Max(143,ActualHeight-275)):
            compact?Math.Clamp(width*.466,78,Math.Max(78,rowHeight-labelHeight-13)):
            Math.Clamp(width*.455,95,Math.Max(143,ActualHeight-Hero.Height-278));
        Cards.Margin=new Thickness(0,0,-12,0);
        foreach(var game in filtered)
        {
            var grid=new Grid{Width=width};
            grid.RowDefinitions.Add(new RowDefinition{Height=new GridLength(imageHeight)});
            grid.RowDefinitions.Add(new RowDefinition{Height=new GridLength(labelHeight)});
            var art=new Border{CornerRadius=new CornerRadius(10,10,0,0),Background=Ink(40,49,64)};
            covers[game.Key]=art;
            if(game.Cover!=null)art.Background=new ImageBrush(game.Cover){Stretch=Stretch.UniformToFill};
            else art.Child=new TextBlock{Text=game.Name,FontSize=22,TextWrapping=TextWrapping.Wrap,TextAlignment=TextAlignment.Center,Margin=new Thickness(12),VerticalAlignment=VerticalAlignment.Center,FontWeight=FontWeights.Bold};
            grid.Children.Add(art);
            var caption=new DockPanel{Margin=compact?new Thickness(10,0,9,0):new Thickness(16,0,14,0),VerticalAlignment=VerticalAlignment.Center};
            var icon=new TextBlock{Text=stars.Contains(game.Key)?"\uE735":"\uE76C",Foreground=stars.Contains(game.Key)?(System.Windows.Media.Brush)Resources["Accent"]:Brushes.LightGray,Style=(Style)Resources["Icon"]};
            DockPanel.SetDock(icon,Dock.Right);caption.Children.Add(icon);
            caption.Children.Add(new TextBlock{Text=game.Name,FontSize=compact&&width<260?13:16,FontWeight=FontWeights.SemiBold,TextTrimming=TextTrimming.CharacterEllipsis});
            Grid.SetRow(caption,1);grid.Children.Add(caption);
            var button=new Button{Tag=game,Padding=new Thickness(0),Content=grid,ToolTip=game.Name+"  ·  "+game.Platform,Margin=new Thickness(0,0,12,compact?10:14)};
            button.Click+=(_,_)=>FocusTitle((ClubTitle)button.Tag);
            button.MouseDoubleClick+=(_,_)=>ActivateGame((ClubTitle)button.Tag);
            Cards.Children.Add(button);
        }
    }
    private void FocusTitle(ClubTitle game)
    {
        if(compact)ChangeLayout(this,new RoutedEventArgs());
        Select(game);Scroller.ScrollToTop();
    }
    private void ActivateGame(ClubTitle? game)
    {
        if(samples){if(!compact)ChangeLayout(this,new RoutedEventArgs());return;}
        if(!active)Login?.Invoke();
        else if(game!=null)Launch?.Invoke(game);
    }
    private void Step(int delta)
    {
        var n=visibleGames.Length;
        if(n>0)Select(visibleGames[(Array.IndexOf(visibleGames,selected)+n+delta)%n]);
    }
    private void AllClick(object s,RoutedEventArgs e){category=All;onlyStars=false;Search.Clear();RenderList();Scroller.ScrollToTop();}
    private void BarClick(object s,RoutedEventArgs e){if(active)Order?.Invoke();else Notice("Bar uchun avval seans oching.");}
    private void CallClick(object s,RoutedEventArgs e)=>Help?.Invoke();
    private void AccountClick(object s,RoutedEventArgs e){if(!active)Login?.Invoke();else Profile?.Invoke();}
    private void ExitClick(object s,RoutedEventArgs e)=>Quit?.Invoke();
    private void PlayClick(object s,RoutedEventArgs e)=>ActivateGame(selected);
    private void Reload(object s,RoutedEventArgs e)=>StartScan();
    private void PrevClick(object s,RoutedEventArgs e)=>Step(-1);
    private void NextClick(object s,RoutedEventArgs e)=>Step(1);
    private void FavoriteClick(object s,RoutedEventArgs e)
    {
        if(selected==null)return;
        if(!stars.Add(selected.Key))stars.Remove(selected.Key);
        RenderList();Select(selected);
    }
    private void FilterClick(object s,RoutedEventArgs e){onlyStars=!onlyStars;RenderList();Scroller.ScrollToTop();}
    private void SearchChanged(object s,TextChangedEventArgs e){Placeholder.Visibility=When(Search.Text=="");RenderList();Scroller.ScrollToTop();}
    private void SearchKey(object s,KeyEventArgs e)
    {
        if(e.Key==Key.Enter&&Cards.Children.Count>0)FocusTitle((ClubTitle)((Button)Cards.Children[0]).Tag);
        if(e.Key==Key.Escape&&Search.Text.Length>0){Search.Clear();e.Handled=true;}
    }
}
