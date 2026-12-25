# Softech'ni Windows'dan olib tashlash

Windows sozlamalarida **Ilovalar → O‘rnatilgan ilovalar** bo‘limidan **Softech Game Club Server** yoki **Softech Game Club Client** ni tanlang. **O‘chirish** tugmasini bosing va Windows administrator so‘rovini tasdiqlang.

- Kerak bo‘lsa dastur papkasidagi `SoftechUninstall.exe` ni bevosita oching. Modul shu papkadagi paketga tegishli. Uni boshqa papkaga ko‘chirmang.
- Birinchi oynada aloqa tekshiruvi, qayta o‘rnatish bo‘yicha yordam va qo‘llab-quvvatlash raqamlari bor. Sabab tanlash shart emas. **Dasturni saqlash** oynani yopadi.
- **O‘chirishga o‘tish** yakuniy tasdiqni ko‘rsatadi. Jarayon faqat **Ha, o‘chirish** bosilganda boshlanadi. Yashirin o‘chirish rejimi yo‘q.

## Server

Kassa oynasini yoping va faol seanslarni tugating. Xizmat avtomatik to‘xtatiladi. Baza mavjud bo‘lsa, tekshirilgan nusxasi `data/backups/uninstall-*.db` ga saqlanadi. Ochiq seans, ochiq favqulodda seans, yangilash qulfi, buzilgan baza yoki muvaffaqiyatsiz zaxira o‘chirishga to‘sqinlik qiladi.

## Klient

Faol seansni kassada yakunlang. Shu klient ishlayotgan Windows hisobida o‘chirish oynasiga amaldagi favqulodda chiqish parolini kiriting. Bo‘sh klient ruxsatni o‘zi ham tekshiradi va admin panelidagi odatiy chiqish tartibida yopiladi. Yordamchi jarayon ham tugagandan keyin fayllar olib tashlanadi. Task Manager orqali majburan yopmang.

Klient javob bermasa yoki boshqa Windows hisobida ishlayotgan bo‘lsa, fayllarni o‘chirish to‘xtaydi. O‘sha hisobda klient admin panelidan **Dasturdan chiqish** ni tanlab, qayta urinib ko‘ring. Parol sozlanmagan yoki buzilgan bo‘lsa, avval uni tiklang.

Softech saqlagan avvalgi Windows sozlamalari, jumladan Ctrl+Alt+Del menyusi, klient kutilmaganda yopilganidan keyin ham tekshiriladi. Avvaldan qo‘yilgan cheklovlar saqlanadi. Zaxirasi yo‘q qiymatlar o‘zgarmaydi. Menyu yangilanmasa Windows hisobidan chiqib qayta kiring.

## Klubni butunlay o‘chirish

Faqat serverda alohida **Klub va barcha ma’lumotlarni o‘chirish** tugmasi bor. Odatiy **Faqat dasturni o‘chirish** usulida baza saqlanadi. Klientdan bulutdagi klubni o‘chirib bo‘lmaydi.

To‘liq o‘chirish qaytarilmaydi. Faol litsenziya, internet, kassa va bulutdagi mos qurilma hamda kassaga qo‘llangan klub egasining hisobi kerak. Egasi klub raqamini tekshiradi va o‘z login-parolini kiritadi. So‘ng ekranda ko‘rsatilgan `OCHIRISH 51` kabi tasdiq matnini aynan kiritib, **Butunlay o‘chirish** tugmasini bosadi. 51 bu yerda namuna.

Bu rejimda yangi zaxira yaratilmaydi. Dastur o‘z papkasidagi kassa bazasi, konfiguratsiya, data, logs, updates, .ota va .service ichidagi fayllarni, shuningdek joriy Windows foydalanuvchisining SoftechCockpit WebView2 keshini tozalaydi. Bu papkalarga shaxsiy fayllarni joylashtirmang. Klubning bulut yozuvlari va botdagi klub bog‘lanishlari olib tashlanadi. Umumiy Telegram hisoblari, boshqa klublar, alohida saqlangan eksportlar, boshqa kompyuterlardagi nusxalar va provayderning zaxiralari doiradan tashqarida.

Bulut va mahalliy fayllar o‘chirilgach, litsenziya boti Super Admin’ga klub nomi, raqami va vaqtini yuboradi. Aloqa uzilsa, shu Windows hisobida o‘chirish oynasini qayta ochib **Tekshirish va davom etish** ni bosing. Bulutdagi o‘chirish yakunlanganidan so‘ng uni bekor qilib bo‘lmaydi. Tasdiq avvalgi so‘rovga bog‘langan. Shu sabab jarayon tugamaguncha papkani ko‘chirmang yoki dasturni qayta o‘rnatmang.

Bulutni tayyorlash uchun mobil va bron migratsiyalaridan so‘ng `migrations/20261227_club_erasure.sql` ni qo‘llash hamda Vercel API kodini chiqarish zarur. Amaldagi SOFTECH_CLOUD_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID va Supabase servis sozlamalarini tekshiring. Bulut sinovi uchun `node tests/club-erasure.mjs` ishlatiladi. Sinov mahalliy PGlite va sun’iy bot bilan ishlaydi.

## Oddiy o‘chirishda saqlanadigan ma’lumotlar

Baza, litsenziya, sozlamalar, parol tekshiruv ma’lumoti, jurnallar, zaxiralar va paketga kirmagan fayllar saqlanadi. Bu kompyuterni boshqa egaga topshirish uchun ma’lumotlarni tozalash vositasi emas. Sozlamalarni qayta ishlatish uchun avvalgi papkaga qayta o‘rnating. O‘chirish vositasi Windows qayta ishga tushganda tozalanadi. Qolgan Windows yozuvlari haqida ogohlantirish bo‘lsa, texnik yordamga murojaat qiling.

## Yangi o‘rnatma va yangilanish

Har ikki yangi Setup o‘chirish oynasini Windows ro‘yxatiga qo‘shadi. Ushbu modul kirgan OTA paketiga o‘tgan avvalgi nusxalarda dastur oynasi keyingi marta ishga tushganida ro‘yxat yangilanadi. Faqat Windows xizmati ishga tushishi yetarli emas.

## Sinov

Windows, .NET 8 SDK va Node.js 22 bilan loyiha papkasidan `dotnet run --project tests/Uninstall/Uninstall.Tests.csproj` ni bajaring. Testlar vaqtinchalik fayllar va SQLite namunasida ishlaydi. Oynalarning ko‘rinishi `.test-output/uninstall/` ichiga yoziladi.

Alohida, qayta tiklanadigan Windows sinov mashinasida haqiqiy Setup, OTA, Windows dasturlar ro‘yxati, UAC, faol seans, parol, xizmat, firewall, yorliqlar, qayta yuklash va o‘sha papkaga qayta o‘rnatishni ham tekshiring. Sinovda dasturdan boshqa ilovaga tegishli vazifa yoki firewall qoidasi o‘zgarmasligi kerak.
