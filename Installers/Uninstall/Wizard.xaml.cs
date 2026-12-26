using System.ComponentModel;
using System.IO;
using System.Net.Sockets;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using Softech.Updates;

namespace Softech.Remove;

public partial class Wizard : Window
{
    private readonly Installation app;
    private readonly Removal removal;
    private string page="home";
    private bool busy;
    private const string Phone="+998 95 222 06 44";
    private const string Phones=Phone+"     /     +998 99 563 45 16";
    internal Wizard(Installation package)
    {
        InitializeComponent();
        Icon=(ImageSource)FindResource("MonoMark");
        MaxHeight=SystemParameters.WorkArea.Height;
        MaxWidth=SystemParameters.WorkArea.Width;
        app=package;
        removal=new Removal(app);
        Title=UninstallRegistration.Title(app.Server)+" • O‘chirish";
        Badge.Text=(app.Server?"KASSA":"KLIENT")+"   /   v"+app.Manifest.Version;
        IssueHint.Text=app.Server?"Windows xizmati va kassa holatini tekshirish":"Sozlamalar va kassa bilan aloqani tekshirish";
        ShowPage(removal.Pending?"resume":"home");
        PreviewKeyDown+=(_,e)=>{if(e.Key==Key.Escape&&!busy)Close();};
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        if(busy)e.Cancel=true;
        base.OnClosing(e);
    }
    private void CancelClick(object sender,RoutedEventArgs e)=>Close();
    private void Previous(object sender,RoutedEventArgs e)=>ShowPage(page=="erase"?"confirm":"home");
    private void ChooseErase(object sender,RoutedEventArgs e)
    {
        try{ShowPage("erase");}
        catch(Exception ex){ShowPage("confirm");Notice.Text=ex.Message;}
    }
    private void CopyNumber(object sender,RoutedEventArgs e)
    {
        try{Clipboard.SetText(Phone);Copy.Content="Raqam nusxalandi";}
        catch{Notice.Text="Raqamni belgilab Ctrl+C yordamida nusxalang.";}
    }
    private static Visibility When(bool on)=>on?Visibility.Visible:Visibility.Collapsed;
    private static SolidColorBrush ColorOf(string code)=>new((Color)ColorConverter.ConvertFromString(code));
    internal void ShowPage(string next)
    {
        var club=next=="erase"?removal.Identity():null;
        page=next;
        OwnerLogin.Clear();OwnerPass.Clear();EraseText.Clear();
        OwnerForm.Visibility=When(next=="erase");
        EraseChoice.Visibility=When(app.Server&&next=="confirm");
        Caption.Foreground=ColorOf(next=="erase"?"#FFA9B5":"#69DCCB");
        Location.Visibility=When(next!="erase");
        var confirm=page=="confirm";
        Password.Clear();
        Notice.Text="";
        Options.Visibility=When(page=="home");
        Detail.Visibility=When(page!="home");
        Credentials.Visibility=When(confirm&&!app.Server);
        Back.Visibility=When(page!="home"&&page!="done"&&page!="resume");
        Copy.Visibility=When(page=="call");
        Copy.Content="Birinchi raqamni nusxalash";
        Cancel.Visibility=When(page!="done"&&page!="resume");
        Next.Content=confirm?"Ha, o‘chirish":page=="done"?"Yopish":"O‘chirishga o‘tish  ›";
        Next.Background=ColorOf(confirm?"#BD364B":"#1B2536");
        Next.BorderBrush=ColorOf(confirm?"#F36978":"#41516A");
        Location.Text=app.Root;
        Scroll.ScrollToTop();
        switch(page)
        {
            case "erase":
                Heading.Text="Klubni butunlay o‘chirish";
                Intro.Text="Kassa bazasi, ichki zaxiralar, sozlamalar, litsenziya va bulutdagi klub o‘chadi. Mijozlar, bronlar va hisob-kitoblar tarixi yo‘qoladi.";
                Caption.Text="№"+club!.Id+"   ·   "+club.Name;
                Description.Text="Amal qaytarilmaydi. Zaxira yaratilmaydi. Super Admin xabar oladi.";
                Prompt.Content="Tasdiqlash uchun OCHIRISH "+club.Id+" deb yozing";
                Next.Content="Butunlay o‘chirish";
                Next.Background=ColorOf("#BD364B");
                Next.BorderBrush=ColorOf("#F36978");
                OwnerLogin.Focus();
                break;
            case "resume":
                Heading.Text="O‘chirish holatini tekshirish";
                Intro.Text="Oldingi so‘rov yakunlanmagan. Shu Windows hisobi orqali internetga ulaning va davom eting.";
                Caption.Text="Qayta o‘rnatishga shoshilmang";
                Description.Text="Bulut o‘chirishni tasdiqlagan bo‘lsa, qolgan fayllar tozalanadi va Telegram xabari tekshiriladi. Tasdiqlanmagan so‘rov bekor qilinadi.";
                Next.Content="Tekshirish va davom etish";
                break;
            case "home":
                Heading.Text=app.Server?"Kassa dasturini o‘chirmoqchimisiz?":"Klientni o‘chirmoqchimisiz?";
                Intro.Text="Muammoni birga hal qilishimiz mumkin. Quyidagilardan birini tanlang yoki to‘g‘ridan to‘g‘ri o‘chirishga o‘ting.";
                break;
            case "issue":
                Heading.Text="Tezkor tekshiruv";
                Intro.Text="Tekshiruv sozlamalarni o‘zgartirmaydi va faol seanslarni to‘xtatmaydi.";
                Caption.Text="Tekshirilyapti…";
                Description.Text="Bir necha soniya kuting.";
                break;
            case "move":
                Heading.Text="Qayta o‘rnatish uchun o‘chirish shart emas";
                Intro.Text="Avval faol seanslarni yakunlang va dastur oynasini yoping.";
                Caption.Text=app.Server?"SoftechServerSetup.exe":"SoftechClientSetup.exe";
                Description.Text=app.Server?
                    "Rasmiy o‘rnatuvchini administrator sifatida oching. Quyidagi mavjud papkani tanlang. Kassa bazasi va sozlamalar saqlanadi. Boshqa kompyuterga ko‘chirishdan oldin texnik yordamga murojaat qiling.":
                    "Rasmiy o‘rnatuvchini administrator sifatida oching. Quyidagi papkani tanlang, kassa manzili va PC raqamini tekshiring. Mavjud favqulodda chiqish parolini tayyorlab qo‘ying.";
                break;
            case "call":
                Heading.Text="Softech texnik yordami";
                Intro.Text="Mutaxassisga klub raqami, dastur versiyasi va ekrandagi xabarni ayting. Parol va litsenziya kalitini yubormang.";
                Caption.Text="Telefon orqali bog‘lanish";
                Description.Text=Title.Split('•')[0]+" · v"+app.Manifest.Version;
                Location.Text=Phones;
                break;
            case "confirm":
                if(app.Server)Next.Content="Faqat dasturni o‘chirish";
                Heading.Text=app.Server?"Kassani o‘chirishni tasdiqlang":"Klientni o‘chirishni tasdiqlang";
                Intro.Text=app.Server?"Kassa oynasini yoping. Windows xizmati, dastur fayllari va yorliqlar olib tashlanadi. Faol seans bo‘lsa, o‘chirish to‘xtaydi.":
                    "Seansni yakunlang. Shell’da «Texnik xizmat» → «Klientni yopish»ni bosing. O‘yinchi hisobidan chiqmang. Avval Windows sozlamalari tiklanadi, keyin klient o‘chiriladi.";
                Caption.Text=app.Server?"Hisob-kitob va amallar tarixi saqlanadi":"O‘yinlar va sozlamalar saqlanadi";
                Description.Text=app.Server?"Mavjud baza uchun qo‘shimcha zaxira yaratiladi. Baza, sozlamalar va litsenziya shu papkada qoladi.":
                    "PC raqami, kassa manzili va mahalliy sozlamalar shu papkada qoladi. Kassadagi hisob-kitob o‘zgarmaydi.";
                Cancel.Focus();
                break;
        }
    }

    private async void Help(object sender,RoutedEventArgs e)
    {
        ShowPage((string)((Button)sender).Tag);
        if(page!="issue")return;
        var result=await Task.Run(Diagnose);
        if(page!="issue"||!IsLoaded)return;
        Caption.Text=result.Item1;
        Description.Text=result.Item2+"\n\nTexnik yordam  ·  "+Phones;
    }

    private async Task<(string,string)> Diagnose()
    {
        try
        {
            var host="127.0.0.1";
            int port=5000;
            if(app.Server)
            {
                if(!ServerService.Installed(app.Root))return ("Windows xizmati topilmadi","SoftechServerSetup.exe orqali shu papkaga qayta o‘rnating.");
                CashierSafety.Check(app,false);
            }
            else
            {
                using var cfg=JsonDocument.Parse(File.ReadAllText(Softech.Security.PlayerShell.ConfigPath(app.Root)));
                if(!Uri.TryCreate(cfg.RootElement.GetProperty("serverUrl").GetString(),UriKind.Absolute,out var uri) ||
                   uri.Scheme is not ("ws" or "wss"))throw new InvalidDataException();
                host=uri.Host;port=uri.Port;
            }
            using var tcp=new TcpClient();
            using var timeout=new CancellationTokenSource(3000);
            try{await tcp.ConnectAsync(host,port,timeout.Token);}
            catch{return ("Kassa portiga ulanib bo‘lmadi",app.Server?"Windows xizmatlaridan SoftechServer holatini tekshiring. Faol seans bo‘lsa, xizmatni qayta ishga tushirmang.":"Kassa manzilini, LAN kabelini va serverdagi Softech xizmatini tekshiring. PC raqamini o‘zgartirmang.");}
            return ("Kassa porti javob berdi","Aloqa mavjud. Muammo saqlansa, ekrandagi xato matnini texnik yordamga ayting.");
        }
        catch(IOException ex)when(app.Server){return ("Kassani tekshiring",ex.Message);}
        catch{return ("Sozlamalar tekshirilmadi","Mos Setup orqali mavjud papkaga qayta o‘rnating yoki texnik yordamga murojaat qiling.");}
    }

    private async void Forward(object sender,RoutedEventArgs e)
    {
        if(busy)return;
        if(page=="done"){Close();return;}
        var purge=page is "erase" or "resume";
        if(page!="confirm"&&!purge){ShowPage("confirm");return;}
        var login=OwnerLogin.Text;
        var ownerPassword=OwnerPass.Password;
        var confirmation=EraseText.Text;
        OwnerPass.Clear();
        EraseChoice.IsEnabled=OwnerForm.IsEnabled=false;
        var password=Password.Password;
        Password.Clear();
        busy=true;
        Next.IsEnabled=Cancel.IsEnabled=Back.IsEnabled=Password.IsEnabled=false;
        Progress.Visibility=Visibility.Visible;
        Notice.Text="Ruxsat tekshirilyapti…";
        var progress=new Progress<string>(value=>{if(busy)Notice.Text=value;});
        try
        {
            Result result=purge?await Task.Run(()=>removal.Purge(login,ownerPassword,confirmation,progress)):
                await Task.Run(()=>removal.Run(password,progress));
            ShowPage("done");
            Heading.Text=result.Warnings.Count==0?"Dastur o‘chirildi":"Tozalash to‘liq yakunlanmadi";
            Intro.Text="Softech’dan foydalanganingiz uchun rahmat. O‘chirish modulining qoldig‘i Windows qayta ishga tushganda tozalanadi.";
            if(!app.Server)Intro.Text="Klient olib tashlandi. Agar Ctrl+Alt+Del menyusi yangilanmagan bo‘lsa, Windows hisobidan chiqib qayta kiring.";
            Caption.Text=result.Backup!=null?"Tekshirilgan zaxira nusxasi":"Saqlangan sozlamalar";
            Description.Text="Qayta o‘rnatish uchun shu kompyuterda avvalgi dastur papkasini tanlang."+
                (result.Preserved>0?" O‘zgartirilgan fayllar saqlandi • "+result.Preserved:"");
            Location.Text=result.Backup??app.Root;
            if(result.PlayerRestored)
            {
                Intro.Text="Softech Shell olib tashlandi. Ishlaringizni saqlang. O‘yinchi hisobidan chiqib qayta kirganda Windows ish stoli ochiladi.";
                Caption.Text="O‘yinchi sozlamalari saqlandi";
                Description.Text="Sozlamalar PlayerData ichida qoldi. Shell’ni qayta o‘rnatish uchun bo‘sh papka tanlang.";
            }
            if(purge)
            {
                Heading.Text="Klub ma’lumotlari o‘chirildi";
                Intro.Text="Kassa bazasi va klubning bulutdagi ma’lumotlari olib tashlandi.";
                Caption.Text="Telegram xabarni qabul qildi";
                Description.Text="Super Admin’ga yakuniy xabar yuborildi. Tashqi nusxalar va boshqa kompyuterlarga tegilmadi.";
                Location.Visibility=Visibility.Collapsed;
            }
            if(result.Warnings.Count>0)Notice.Text="Tekshirish kerak • "+string.Join(", ",result.Warnings);
        }
        catch(Exception ex)
        {
            if(purge && removal.Pending)ShowPage("resume");
            else if(page=="resume")ShowPage("home");
            Notice.Text=ex is JsonException?"Sozlamalar o‘qilmadi. Texnik yordamga murojaat qiling.":ex.Message;
            Scroll.ScrollToEnd();
        }
        finally
        {
            busy=false;
            EraseChoice.IsEnabled=OwnerForm.IsEnabled=true;
            Progress.Visibility=Visibility.Collapsed;
            Next.IsEnabled=Cancel.IsEnabled=Back.IsEnabled=Password.IsEnabled=true;
        }
    }
}
