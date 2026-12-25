using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Input;
using NetCafeClient;
using NetCafeClient.Views;
using NetCafeClient.Services.Games;

internal static class Program
{
    [STAThread] static int Main(string[] args)
    {
        var app=new Application();
        var menu=new GameLibraryView();
        if(args.Contains("--gallery-test"))return Gallery(menu);
        if(args.Contains("--self-test"))return Smoke(menu);
        // A separate normal-user app, no server, watchdog, auto-update or Windows restrictions.
        var root=new Grid();root.Children.Add(menu);
        var host=new Window{Title="Softech · Sinov",MinWidth=810,MinHeight=560,Content=root,Background=Brushes.Black,
            Width=Math.Clamp(SystemParameters.WorkArea.Width*.85,810,1440),
            Height=Math.Clamp(SystemParameters.WorkArea.Height*.85,560,900),WindowStartupLocation=WindowStartupLocation.CenterScreen,
            WindowState=WindowState.Maximized,WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize};
        bool active=false,member=false;
        BarShopWindow? shop=null;
        var panel=new StackPanel{Width=355};
        var layer=new Border{Background=new SolidColorBrush(Color.FromArgb(197,5,7,11)),Visibility=Visibility.Collapsed,
            Child=new Border{CornerRadius=new CornerRadius(20),Padding=new Thickness(30),Background=new SolidColorBrush(Color.FromRgb(26,30,37)),
                VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Center,Child=panel}};
        root.Children.Add(layer);
        void Hide(){layer.Visibility=Visibility.Collapsed;menu.IsEnabled=true;menu.Focus();}
        var elapsed=new System.Diagnostics.Stopwatch();
        var clock=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(1)};
        void Tick()=>menu.SessionLine($"Sinov  ·  {elapsed.Elapsed:hh\\:mm\\:ss}",true);
        clock.Tick+=(_,_)=>Tick();
        host.Closed+=(_,_)=>clock.Stop();
        void State(bool open,bool logged)
        {
            shop?.Close();Hide();active=open;member=logged;
            menu.SetState(1,active,false,member?"Sinov":null,member?50000:0,true);
            if(active){elapsed.Restart();Tick();clock.Start();}
            else{clock.Stop();elapsed.Reset();}
        }
        void Label(string text,int font)=>panel.Children.Add(new TextBlock{Text=text,TextWrapping=TextWrapping.Wrap,
            FontSize=font,Foreground=Brushes.White,Margin=new Thickness(0,0,0,14),FontWeight=font>18?FontWeights.Bold:FontWeights.Normal});
        void Choice(string text,Action action,bool primary=false)
        {
            var button=new Button{Content=text,FontSize=16,FontWeight=FontWeights.SemiBold,Cursor=Cursors.Hand,BorderThickness=new Thickness(0),
                Margin=new Thickness(0,6,0,0),Height=45,Foreground=primary?Brushes.Black:Brushes.White,
                Background=new SolidColorBrush(primary?Color.FromRgb(200,255,49):Color.FromRgb(50,58,70))};
            button.Click+=(_,_)=>action();panel.Children.Add(button);
            if(panel.Children.Count==3)button.Focus();
        }
        void Dialog(string title,string info)
        {
            menu.IsEnabled=false;
            layer.Visibility=Visibility.Visible;panel.Children.Clear();Label(title,25);Label(info,15);
        }
        menu.Login+=()=>{
            Dialog("Sinov seansi","Kassaga ulanmaydi. Vaqt faqat sinov uchun ko‘rsatiladi, pul yechilmaydi. Haqiqiy o‘yin faqat tasdiqlasangiz ochiladi.");
            Choice("Shaxsiy hisob bilan sinash",()=>State(true,true),true);
            Choice("Mehmon sifatida sinash",()=>State(true,false));Choice("Orqaga",Hide);
        };
        void ConfirmEnd()
        {
            Dialog("Sinov seansini tugatasizmi?","O‘yinlar menyusiga qaytasiz. Kassaga hech qanday ma’lumot yuborilmaydi.");
            Choice("Davom etish",Hide,true);
            Choice("Seansni tugatish",()=>State(false,false));
        }
        menu.Finish+=ConfirmEnd;
        menu.Profile+=()=>{
            Dialog(member?"Shaxsiy hisob":"Mehmon",member?"Login   ·   Sinov\nBalans   ·   50 000 so‘m\nKompyuter   ·   PC-01\n\nBu namunaviy hisob.":"PC-01   ·   Sinov seansi");
            Choice("Seansni tugatish",ConfirmEnd,true);Choice("Orqaga",Hide);
        };
        menu.Order+=()=>{
            if(!active)return;
            if(shop!=null){shop.Activate();return;}
            shop=BarShopWindow.Preview();shop.Owner=host;
            shop.SetClientContext(1,member?"Sinov":"Mehmon",member?50000:0,member);
            shop.Closed+=(_,_)=>shop=null;shop.Show();
        };
        menu.Help+=()=>menu.Notice("Sinov rejimi. Kassaga chaqiruv yuborilmadi.");
        menu.Launch+=game=>{
            if(!active)return;
            Dialog(game.Name,"O‘yin bu kompyuterda ochiladi.\n"+(game.Executable??"Steam"));
            Choice("Orqaga",Hide);
            Choice("O‘yinni ochish",()=>{
                Hide();
                try{if(GameStart.Request(game,()=>active)) {menu.Notice("Ishga tushirish so‘rovi yuborildi.");return;}}catch{}
                menu.Notice("O‘yinni ochib bo‘lmadi. Kutubxonani yangilang.");
            },true);
        };
        menu.Quit+=()=>host.Close();
        host.KeyDown+=(_,e)=>{
            if(e.Key==Key.Escape){if(layer.IsVisible)Hide();else host.Close();e.Handled=true;}
            if(e.Key==Key.F11&&!e.IsRepeat)
            {
                if(host.WindowState==WindowState.Maximized)
                {
                    host.WindowState=WindowState.Normal;
                    host.WindowStyle=WindowStyle.SingleBorderWindow;
                    host.ResizeMode=ResizeMode.CanResize;
                    host.Left=SystemParameters.WorkArea.Left+(SystemParameters.WorkArea.Width-host.Width)/2;
                    host.Top=SystemParameters.WorkArea.Top+(SystemParameters.WorkArea.Height-host.Height)/2;
                }
                else
                {
                    host.WindowStyle=WindowStyle.None;host.ResizeMode=ResizeMode.NoResize;
                    host.WindowState=WindowState.Maximized;
                }
                e.Handled=true;
            }
        };
        State(false,false);
        return app.Run(host);
    }

    private static int Gallery(GameLibraryView menu)
    {
        Application.Current.ShutdownMode=ShutdownMode.OnExplicitShutdown;
        SynchronizationContext.SetSynchronizationContext(new System.Windows.Threading.DispatcherSynchronizationContext());
        var output=Path.GetFullPath(".test-output/game-menu");
        Directory.CreateDirectory(output);
        using var log=new StreamWriter(Path.Combine(output,"gallery.txt")){AutoFlush=true};
        try
        {
            void Check(bool condition,string label){if(!condition)throw new Exception(label);log.WriteLine("PASS "+label);}
            void Wait(Func<bool> ready)
            {
                var until=DateTime.UtcNow.AddSeconds(75);
                while(!ready()&&DateTime.UtcNow<until)
                {
                    var frame=new System.Windows.Threading.DispatcherFrame();
                    Task.Delay(60).ContinueWith(_=>menu.Dispatcher.BeginInvoke(new Action(()=>frame.Continue=false)));
                    System.Windows.Threading.Dispatcher.PushFrame(frame);
                }
                Check(ready(),"scan finished");
            }
            void Capture(FrameworkElement content,int width,int height,string name)
            {
                content.Measure(new Size(width,height));content.Arrange(new Rect(0,0,width,height));content.UpdateLayout();
                var bmp=new RenderTargetBitmap(width,height,96,96,PixelFormats.Pbgra32);bmp.Render(content);
                var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(bmp));
                using var file=File.Create(Path.Combine(output,name+".png"));encoder.Save(file);
            }
            Button Btn(string name)=>(Button)menu.FindName(name);
            void Click(Button b)=>b.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            var shop=BarShopWindow.Preview();
            typeof(BarShopWindow).GetMethod("InitializeCatalogAsync",System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic)!.Invoke(shop,null);
            Capture((FrameworkElement)shop.Content,1060,700,"bar-updated");
            static IEnumerable<Button> Controls(DependencyObject parent)
            {
                for(int i=0;i<VisualTreeHelper.GetChildrenCount(parent);i++){
                    var item=VisualTreeHelper.GetChild(parent,i);
                    if(item is Button b)yield return b;
                    foreach(var other in Controls(item))yield return other;
                }
            }
            var add=Controls((ItemsControl)shop.FindName("CatalogItemsControl")).Where(b=>b.Tag is NetCafeClient.Models.SnackItem).ToList();
            Check(add.Count==6&&add.All(b=>b.ActualHeight>=36),"six add buttons");
            Click(add[0]);Click(add[0]);
            Check(((TextBlock)shop.FindName("TxtCartItemCount")).Text.StartsWith("2"),"two real button clicks add two units");
            shop.Close();
            menu.SetState(1,false,false,demo:true);
            int launches=0;menu.Launch+=_=>launches++;
            Click(Btn("Sample"));
            Wait(()=>Btn("Refresh").IsEnabled);
            var cards=(WrapPanel)menu.FindName("Cards");
            var grid=cards.Children.Cast<Button>().ToList();
            Check(grid.Count==20&&grid.All(b=>!((ClubTitle)b.Tag).Installed),"20 unlaunchable samples");
            log.WriteLine("Covers "+grid.Count(b=>((ClubTitle)b.Tag).Cover!=null));
            foreach(var size in new[]{(1024,768),(1920,1080),(1366,768)})
            {
                Capture(menu,size.Item1,size.Item2,"games-20-"+size.Item1);
                var points=cards.Children.Cast<Button>().Select(b=>b.TranslatePoint(new Point(),cards)).ToArray();
                var rows=points.GroupBy(p=>Math.Round(p.Y)).Select(g=>g.Count()).ToArray();
                var scroll=(ScrollViewer)menu.FindName("Scroller");
                log.WriteLine($"{size.Item1} rows {string.Join(",",rows)} scroll {scroll.ScrollableHeight}");
                Check(rows.Length==4&&rows.All(n=>n==5)&&scroll.ScrollableHeight<1,"all cards fit "+size.Item1);
            }
            menu.SetState(1,true,false,"Sinov",50000,true);
            menu.SessionLine("Sinov  ·  00:03:18",true);
            ((TextBlock)menu.FindName("Clock")).Text="12:30";
            var finish=0;
            menu.Finish+=()=>finish++;
            Click(Btn("End"));
            Check(finish==1&&Btn("End").Visibility==Visibility.Visible,"active session exposes end confirmation");
            foreach(var size in new[]{(810,560),(1366,768)})
            {
                Capture(menu,size.Item1,size.Item2,"active-"+size.Item1);
                var footer=new FrameworkElement[]{(TextBlock)menu.FindName("Status"),(TextBlock)menu.FindName("Details"),Btn("End"),Btn("Sample"),(TextBlock)menu.FindName("Clock")};
                double edge=0;
                foreach(var item in footer)
                {
                    var x=item.TranslatePoint(new Point(),menu).X;
                    Check(item.ActualWidth>0&&x>=edge-1&&x+item.ActualWidth<=size.Item1,item.Name+" fits "+size.Item1);
                    edge=x+item.ActualWidth;
                }
            }
            var firstCard=cards.Children[0];
            menu.SetState(1,true,true,"Sinov",40000,true);
            Check(ReferenceEquals(firstCard,cards.Children[0]),"connection and funds update keeps the same cards");
            var selection=new GameLibraryView();
            var target=(ClubTitle)((Button)cards.Children[19]).Tag;
            var other=(ClubTitle)((Button)cards.Children[1]).Tag;
            typeof(GameLibraryView).GetMethod("ResumeSelection",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Instance)!.Invoke(selection,new object[]{target.Key});
            selection.ShowGames(new[]{other,target});
            Check(((TextBlock)selection.FindName("Title")).Text==target.Name,"selection survives delayed catalogue loading");
            Click((Button)cards.Children[19]);Click(Btn("Play"));
            Check(launches==0&&((Grid)menu.FindName("Hero")).Visibility==Visibility.Collapsed,"sample cannot launch and returns to grid");
            var field=(TextBox)menu.FindName("Search");field.Text="Dota";
            Check(cards.Children.Count==1,"search 20 samples");
            var tabs=(WrapPanel)menu.FindName("Categories");
            Button Tab(string name)=>tabs.Children.Cast<Button>().Single(b=>(string)b.Tag==name);
            var title=(TextBlock)menu.FindName("Title");
            Click(Tab("Shuter"));
            Check(cards.Children.Count==0&&title.Text=="O‘yinlar"&&!Btn("Play").IsEnabled,"no stale selection when a search misses");
            field.Clear();
            Check(cards.Children.Count==6&&cards.Children.Cast<Button>().All(b=>((ClubTitle)b.Tag).Category=="Shuter"),"shooter filter");
            Click(Tab("Strategiya"));
            Check(cards.Children.Count==2&&title.Text=="Dota 2","strategy selection");
            Capture(menu,1366,768,"games-strategy");
            Click((Button)cards.Children[0]);
            var paging=(StackPanel)menu.FindName("Paging");
            Click((Button)paging.Children[1]);
            Check(title.Text.StartsWith("Age of Empires"),"paging stays in genre");
            Click(Btn("Favorite"));Click(Btn("Filter"));
            Check(cards.Children.Count==1&&title.Text.StartsWith("Age of Empires"),"favorites intersect genre");
            Click(Btn("Favorite"));
            Check(cards.Children.Count==0&&!Btn("Play").IsEnabled,"removing last favorite clears hero");
            Click(Btn("Filter"));Click(Btn("Play"));
            Click(Tab("Bolalar uchun"));
            Check(cards.Children.Count==1&&title.Text.StartsWith("LEGO")&&paging.Visibility==Visibility.Collapsed,"curated family group");
            Click(Btn("Home"));
            Check(cards.Children.Count==20&&launches==0,"home clears all filters");
            Click(Tab("Sport"));
            Click(Btn("Sample"));Wait(()=>Btn("Refresh").IsEnabled);
            Check(field.Text==""&&cards.Children.Cast<Button>().All(b=>((ClubTitle)b.Tag).Installed),"restore real games");
            menu.ShowGames(new[]{new ClubTitle(0,"Unknown","O‘yin","","",null,null),
                new ClubTitle(0,"Local FPS","Taktik shooter","","",null,null,"local-game.exe")});
            Click(Tab("Boshqa"));Click(Btn("Favorite"));
            Check(cards.Children.Count==1&&title.Text=="Unknown"&&tabs.Children.Count==3,"unknown games only in Other, empty groups hidden");
            menu.SetState(1,false,false,demo:true);
            Check(cards.Children.Count==2,"closing a session resets the genre");
            Check(Btn("End").Visibility==Visibility.Collapsed&&((TextBlock)menu.FindName("Details")).Text=="","hidden timer after session");
            Click(Btn("Filter"));
            Check(cards.Children.Count==0,"next guest has no favorites");
            return 0;
        }
        catch(Exception error){log.WriteLine(error);return 1;}
    }

    static int Smoke(GameLibraryView view)
    {
        Application.Current.ShutdownMode=ShutdownMode.OnExplicitShutdown;
        var output=Path.GetFullPath(".test-output/game-menu");
        Directory.CreateDirectory(output);
        var log=Path.Combine(output,"smoke.txt");
        try
        {
            void Check(bool ok,string name){if(!ok)throw new Exception(name);File.AppendAllText(log,"PASS "+name+"\n");}
            File.WriteAllText(log,"");
            var sample=Path.Combine(output,"fixture","Games");
            string testFolder=Path.Combine(sample,"Sample Racing");
            Directory.CreateDirectory(Path.Combine(testFolder,"Bin","Win64"));
            var binary=Path.Combine(testFolder,"Bin","Win64","SampleRacing.exe");
            File.WriteAllText(binary,"sample only");
            File.WriteAllText(Path.Combine(testFolder,"unins000.exe"),"not a game");
            File.WriteAllText(Path.Combine(testFolder,"setup.exe"),"not a game");
            var other=Path.Combine(sample,"Software");
            Directory.CreateDirectory(other);File.WriteAllText(Path.Combine(other,"dxsetup.exe"),"skip");
            var matches=ClubLibrary.Discover(Path.Combine(output,"mock-steam"),new[]{sample});
            Check(matches.Count==1&&matches[0].Name=="Sample Racing"&&matches[0].Executable==binary,"standalone game, subdirectory, installer filters");
            Check(ClubLibrary.TryPlay(matches[0],()=>true,path=>{if(path!=binary)throw new Exception("wrong target");}),"local launch stub");
            File.Delete(binary);
            Check(!ClubLibrary.TryPlay(matches[0],()=>true,_=>throw new Exception("missing game")),"missing game");
            var categoryRoot=Path.Combine(output,"fixture","GenreCases");
            foreach(string folder in new[]{"Warcraft III","VALORANT","My Friend Peppa Pig","My Friend Peppa Pig Remix"})
            {
                var dir=Directory.CreateDirectory(Path.Combine(categoryRoot,folder));
                File.WriteAllText(Path.Combine(dir.FullName,"example.exe"),"metadata fixture only");
            }
            var classified=ClubLibrary.Discover(Path.Combine(output,"mock-steam"),new[]{categoryRoot}).ToDictionary(g=>g.Name,g=>g.Category);
            Check(classified["Warcraft III"]=="Strategiya"&&classified["VALORANT"]=="Shuter","offline local genres");
            Check(classified["My Friend Peppa Pig"]=="Bolalar uchun"&&classified["My Friend Peppa Pig Remix"]=="Boshqa","family title must match fully");
            var sampleShop=BarShopWindow.Preview();
            var members=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;
            typeof(BarShopWindow).GetMethod("InitializeCatalogAsync",members)!.Invoke(sampleShop,null);
            var items=(ItemsControl)sampleShop.FindName("CatalogItemsControl");
            Check(items.Items.Count>0,"demo bar available");
            typeof(BarShopWindow).GetMethod("BtnAddToCart_Click",members)!.Invoke(sampleShop,new object[]{new Button{Tag=items.Items[0]},new RoutedEventArgs()});
            ((Button)sampleShop.FindName("BtnSubmitOrder")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            Check(((Grid)sampleShop.FindName("ConfirmationOverlay")).Visibility==Visibility.Visible,"demo bar order without cashier");
            sampleShop.Close();
            var games=ClubLibrary.Discover();
            view.SetState(1,false,false,demo:true);
            view.ShowGames(games);
            Button Btn(string id)=>(Button)view.FindName(id);
            void Click(string name)=>Btn(name).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            var clicks=0;int starts=0;
            view.Login+=()=>clicks++;view.Launch+=_=>starts++;
            Click("Play");Check(clicks==1&&starts==0,"locked selection opens login only");
            if(games.Count>0){
                Check(!ClubLibrary.TryPlay(games[0],()=>false,_=>throw new Exception("unexpected launch")),"locked launch guard");
                Check(ClubLibrary.TryPlay(games[0],()=>true,_=>starts++),"allowed test launch dispatched to stub");
            }
            var frame=new System.Windows.Threading.DispatcherFrame();
            Task.Delay(450).ContinueWith(_=>view.Dispatcher.BeginInvoke(new Action(()=>frame.Continue=false)));
            System.Windows.Threading.Dispatcher.PushFrame(frame);
            void Render(int width,int height)
            {
                view.Measure(new Size(width,height));view.Arrange(new Rect(0,0,width,height));view.UpdateLayout();
                var bmp=new RenderTargetBitmap(width,height,96,96,PixelFormats.Pbgra32);bmp.Render(view);
                var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(bmp));
                using var stream=File.Create(Path.Combine(output,$"menu-{width}.png"));png.Save(stream);
                Check(view.DesiredSize.Width<=width+1,"render "+width);
            }
            Render(1366,768);Render(1024,768);
            view.SetState(1,true,false,"Sinov",50000,true);
            Render(1920,1080);
            var field=(TextBox)view.FindName("Search");field.Text="zzzz-no-match";
            Check(((WrapPanel)view.FindName("Cards")).Children.Count==0,"search");field.Clear();
            if(games.Count>0){
                Click("Favorite");Click("Filter");
                Check(((WrapPanel)view.FindName("Cards")).Children.Count==1,"favorites");
            }
            GameMenuPolicy Policy(string json)
            {
                using var doc=System.Text.Json.JsonDocument.Parse(json);
                return GameMenuPolicy.Read(doc.RootElement);
            }
            Check(!Policy("{}").Enabled&&!Policy("""{"gameMenu":{"enabled":true}}""").Enabled,"disabled for legacy and incomplete packets");
            Check(!Policy("""{"gameMenu":{"enabled":true,"folders":["C:\\Windows"],"revision":1}}""").Enabled,"system directories refused");
            Check(Policy("""{"gameMenu":{"enabled":true,"folders":["D:\\ClubGames"],"revision":1}}""").Folders.Single()==@"D:\ClubGames","manager game folder");
            var login=new LockWindow{IsAllowClosing=true};
            var idle=new GameLibraryView();
            typeof(LockWindow).GetMethod("AttachMenu",members)!.Invoke(login,new object[]{idle});
            Check(idle.Visibility==Visibility.Collapsed,"startup waits for cashier");
            login.SetLinkState(DeskLink.Cable);
            Check(idle.Visibility==Visibility.Collapsed,"cable warning takes priority");
            login.SetLinkState(DeskLink.Sync);
            Check(idle.Visibility==Visibility.Collapsed,"no login before sync");
            login.SetLinkState(DeskLink.Ready);
            Check(idle.Visibility==Visibility.Collapsed,"ready without manager permission stays on standard login");
            void SetMenu(bool value)=>typeof(LockWindow).GetMethod("ShowGameMenu",members)!.Invoke(login,new object[]{value});
            SetMenu(true);
            Check(idle.Visibility==Visibility.Visible,"idle game page after cashier sync");
            SetMenu(false);
            Check(idle.Visibility==Visibility.Collapsed,"disable restores standard login");
            SetMenu(true);
            login.SetLinkState(DeskLink.Cable);
            Check(idle.Visibility==Visibility.Collapsed,"enabled menu respects lost connection");
            login.SetLinkState(DeskLink.Ready);
            login.SetBookingReserved(true);
            Check(idle.Visibility==Visibility.Collapsed,"reservation takes priority");
            login.SetBookingReserved(false);
            login.ShowEmergencyLockdown("DEVICE_CHECK","Tekshiruv");
            Check(idle.Visibility==Visibility.Collapsed,"license warning takes priority");
            login.ResetFields();
            ((Button)idle.FindName("Play")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            Check(idle.Visibility==Visibility.Collapsed&&((Button)login.FindName("BtnLogin")).IsEnabled,"real login remains reachable");
            login.Close();
            if(Environment.GetEnvironmentVariable("SOFTECH_TEST_COVER")=="1"){
                var entry=new ClubTitle(730,"Counter-Strike 2","Shooter",output,"",null,null);
                var fetched=Task.Run(()=>GameCovers.Fill(entry,CancellationToken.None)).GetAwaiter().GetResult();
                Check(fetched.Cover!=null&&File.Exists(fetched.Scene),"public cover available and cached");
                var read=Task.Run(()=>GameCovers.Fill(entry,new CancellationToken(true))).GetAwaiter().GetResult();
                Check(read.Cover!=null,"cached cover offline");
            }
            return 0;
        }
        catch(Exception ex){File.AppendAllText(log,ex.ToString());return 1;}
    }
}
