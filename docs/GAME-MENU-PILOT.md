# Softech o‘yinlar menyusi

## Kassada ishga tushirish

v1.3.27 da yangi va avvalgi klublarda menyu o‘chiq boshlanadi. Kassa va klientlarni yangilang. Windows yoki RunPad bilan davom etish uchun hech narsa o‘zgartirmang. Menyuni yoqishdan oldin boshqa shell bilan birga ishlamasligini tekshiring.

1. Menejer hisobida **Sozlamalar → Klient kompyuterlar** bo‘limini oching. Oddiy kassir bu sozlamani o‘zgartira olmaydi.
2. Kerakli o‘yinlarni har bir klientning o‘ziga o‘rnating. Kassa o‘yinlarni nusxalamaydi. Steam va Games avtomatik topiladi. Qo‘shimcha mahalliy papkalar uchun har satrga bittadan manzil yozing, masalan `D:\ClubGames`. Tarmoq, tizim va foydalanuvchi papkalarini ishlatmang.
3. **Softech o‘yinlar oynasini yoqish** belgisini tanlang. **Saqlash va qayta qidirish**ni bosib tasdiqlang. Ushbu sozlama butun klubga tegishli. Oflayn klient qayta ulanganda, band klient esa joriy seans tugaganda qabul qiladi.
4. Bo‘sh PC’da katalogni tekshiring. Seans boshlanmasdan o‘yin ishga tushmaydi. Yangi o‘yin o‘rnatganda saqlashni takrorlang yoki katalogdagi yangilashni bosing. Qaytarish uchun belgini olib tashlang va saqlang.

## Sinov

Mustaqil sinov oynasi orqali menyuni klubdagi sozlamani yoqmasdan ko‘rish mumkin.

```powershell
dotnet publish tools/GameMenuPreview/GameMenuPreview.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:PublishDir=../../.test-output/menu-publish/
```

**Softech-GameMenu-Preview.exe** Windows ish stolini almashtirmaydi. Serverga ulanmaydi, Windows xizmatlari, avtoyuklanish yoki kassa hisobini o‘zgartirmaydi. Namuna bar, mehmon va shaxsiy hisob mavjud. O‘yin ishga tushishini tasdiqlasangiz haqiqiy dastur ochiladi. Faqat o‘zingiz ishongan o‘yinlarni oching. Esc bilan chiqasiz, F11 bilan oynani kichraytirasiz.

## O‘yinlarni topish

- Steam o‘rnatish yozuvlari, qo‘shimcha kutubxonalar va lokal muqovalar tekshiriladi. Oddiy disklar uchun Games, GOG Games, Epic Games, Игры va Oyinlar kabi papkalar ko‘riladi. Har bir o‘yinni alohida ichki papkada saqlang. Sinovdagi **+ O‘yin papkasi** joriy ishga tushirish uchun yana bir papka qo‘shadi.
- Dastur papkadagi mos .exe faylini nom, hajm va joylashuv bo‘yicha tanlaydi. Bir nechta versiya, boshqa launcher yoki maxsus parametr talab qiladigan o‘yinlarda natijani qo‘lda tekshiring. Fayllarning haqiqiyligi yoki xavfsizligini skaner tasdiqlamaydi.
- Lokal cover.jpg, header.jpg, poster.jpg yoki cover.png ustuvor. Rasm yo‘q bo‘lsa Steam’dan ID yoki o‘yin nomi bo‘yicha qidiriladi. Nom mos kelmasa avtomatik rasm qo‘yilmaydi. Kesh %LOCALAPPDATA%\\Softech\\Art-v1 da saqlanadi.
- Muqova sinovi uchun SOFTECH_TEST_COVER=1 bilan EXE ni --self-test rejimida ishga tushirish mumkin. Hisobot ishchi papkadagi .test-output/game-menu ichiga yoziladi.

## O‘yin bo‘limlari

Katalog joydagi o‘yinlarga qarab bo‘limlarni ko‘rsatadi. Raqamlar har bir bo‘limdagi jami o‘yinlar sonini bildiradi. Qidiruv va «Saralangan» tanlangan bo‘lim ichida ishlaydi. Yuqoridagi «O‘yinlar» barcha filtrlarni tozalaydi.

Steam identifikatori yoki mahalliy o‘yin nomi ichki ro‘yxat bilan solishtiriladi. Tanilmagan nomlar «Boshqa»ga tushadi. «Bolalar uchun» oldindan belgilangan nomlarni ajratadi. U yoshni tekshirmaydi va boshqa bo‘limlarga kirishni cheklamaydi.

Preview oynasidagi «20 ta o‘yin» namuna katalogini ochadi. «Mening o‘yinlarim» orqali mahalliy katalogga qaytasiz.

## Klub rejimi

Kassadagi menejer sozlamasi tasdiqlangan klientga joriy tarif bilan birga yetib boradi. `--game-shell` menyuni yoqmaydi. Menyu Windows Explorer’ni tizim darajasida almashtirmaydi. Joyida o‘yinlarni ishga tushirish, ikki monitor, haqiqiy bar va shaxsiy hisobni bitta nazorat seansida tekshiring.

Mijoz kutubxonani seansdan oldin ko‘radi. O‘yin ochish faol seansni talab qiladi. Bron, litsenziya ogohlantirishi va admin paroli yuqori ustuvorlikka ega. Balans va seans vaqti amaldagi klient hisobidan olinadi. Admin chaqiruvi 5 daqiqagacha server xotirasida turadi va server qayta ishga tushsa o‘chadi. Bir xil PC va seansdan takroriy chaqiruv navbatda bittaligicha qoladi. Bar summasini kassa hisoblaydi.
