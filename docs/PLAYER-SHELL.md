# Softech Shell’ni bitta PC’da sinash

Kassada menejer **Sozlamalar → Klient kompyuterlar** bo‘limidan klub uchun ikkita rejimdan birini tanlaydi.

| Rejim | Mijoz nimani ko‘radi |
| --- | --- |
| Windows | Seans ochilgach ish stoli yoki klubning mavjud RunPad muhiti. Yangi klub uchun boshlang‘ich rejim. |
| Softech Shell | Tayyorlangan o‘yinchi hisobiga kirganda Softech ochiladi. Kassa ulanish, litsenziya, stol va rejimni tasdiqlagach o‘yinlar katalogi ko‘rinadi. Seans ochilguncha o‘yin ishga tushmaydi. |

Texnik xizmat vaqtinchalik. Uchinchi rejim sifatida saqlanmaydi. Klub sozlamasi o‘zgarsa, faol seans tugaguncha mijozning oynasi almashtirilmaydi. Eski yoki tayyorlanmagan klientga kassa Windows siyosatini masofadan o‘rnatmaydi.

## Tayyorlash

1. Mijozsiz sinov kompyuterida alohida mahalliy **oddiy o‘yinchi** va alohida **administrator** hisoblarini tayyorlang. Administrator hisobiga kirishni oldindan tekshiring. Avtomatik Windows loginini Softech sozlamaydi.
2. Yangilangan Windows 10/11 Pro, Education yoki Enterprise ishlating. Windows Home’da Windows rejimini qoldiring. Softech [Microsoft Custom User Interface](https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-admx-winlogon#customshell) sozlamasini faqat o‘yinchi hisobiga qo‘llaydi.
3. Avval kassani yangilang. Sinov uchun alohida kassa va faqat bitta tayyor PC ishlating. Mavjud RunPad ustiga Shell o‘rnatmang. Avvalgi klient avtomatik ishga tushsa, stol nomi va kassa manzilini qayd eting, sozlamalarni zaxiralang va eski klientni standart o‘chirish orqali olib tashlang. Eski PlayerData saqlangan bo‘lsa alohida toza papka tanlang.
4. O‘yinchi hisobiga kirib **SoftechClientSetup** dasturini oching. Windows tasdig‘ida alohida administrator ma’lumotlarini kiriting. Kassa manzili, stol raqami va favqulodda chiqish parolini tekshiring. **Ushbu o‘yinchi hisobini Softech Shell uchun tayyorlash**ni belgilang. Tasdiqlash oynasida aynan o‘yinchi nomi turishi shart.
5. O‘yinchi hisobidan chiqib qayta kiring. Kassada **Shell tayyorligi → Yangilash** orqali ushbu PC uchun **Tayyor** holatini tekshiring. Menejer **Softech Shell**ni tanlab saqlaydi. Avval Windows ish stoli ochilgan bo‘lsa o‘yinchi hisobidan chiqib qayta kiring.

## Texnik xizmat

- Avval seansni kassada yakunlang. Klient qulf yoki kutish ekranida **Ctrl + Alt + Shift + F12** tugmalarini bosing. Softech favqulodda chiqish parolini kiriting va **Texnik xizmat**ni bosing.
- Windows ish stoli o‘yinchi huquqlari bilan ochiladi. Tizimga dastur o‘rnatish uchun Windows alohida administrator tasdig‘ini so‘rashi mumkin. Kassa texnik xizmat holatini olgach, shu PC’da yangi seans ochishni va unga seans ko‘chirishni rad etadi.
- Ishlarni saqlang. **Softech’ga qaytish**ni bosing va Windows hisobidan chiqishni tasdiqlang. Windows biror ilovani yopishni kutsa, avval undagi hujjatlarni saqlang. O‘yinchi hisobiga qayta kiring. **Tayyor** holatini tekshirgach PC’ni mijozga bering.
- **Klientni yopish** faqat qayta o‘rnatish yoki olib tashlash uchun. Bu tugma ish stolini ochiq qoldiradi. O‘chirishni o‘yinchi hisobi ochiq turganda Windows administrator tasdig‘i bilan bajaring. Uninstall faqat shu o‘rnatishga tegishli interfeys yozuvini olib tashlaydi. Dastur papkasini qo‘lda o‘chirib yubormang.
- Katalog ishlamasa, alohida administrator hisobidan xizmat ko‘rsating. Kassa menyusidagi **Windows** tanlovi o‘yinchi seansida ish stolini ochadi. Windows’ning odatdagi kirish tartibiga butunlay qaytish uchun standart uninstall va Shell belgisisiz qayta o‘rnatish kerak.

## Shell’ni olib tashlash va uzilishdan keyingi tekshiruv

1. Faol seansni yoping. O‘yinchi hisobida **Texnik xizmat → Klientni yopish**ni tanlang. Hisobdan hali chiqmang.
2. Windows dasturlari ro‘yxatidan Softech klientini o‘chiring. Windows alohida administrator tasdig‘ini, Softech esa favqulodda chiqish parolini so‘raydi.
3. Uninstall Windows Explorer faylini, tizimning odatiy interfeysini va aynan shu o‘yinchi profilini tekshiradi. O‘yinchining saqlangan cheklovlarini tiklaydi va shu klientga tegishli Shell yozuvini olib tashlaydi. Qayta tekshiruv tugaguncha dastur fayllari ko‘chirilmaydi.
4. Muvaffaqiyatli tugagach, o‘yinchi hisobidan chiqib qayta kiring. Start, vazifalar paneli, ish stoli va Ctrl+Alt+Del menyusini tekshiring. Boshqa Windows yoki klub siyosatlari o‘z kuchida qoladi.
5. Profil ochilmagan, Windows Explorer topilmagan yoki boshqa interfeys aniqlangan bo‘lsa, uninstall to‘xtaydi. Fayllarni qo‘lda o‘chirmang. Xabarni saqlang va alohida administrator hisobidan sababni tekshiring.
6. Uzilishdan so‘ng Windows ish stoli ochilishi fayllar to‘liq o‘chganini anglatmaydi. O‘chirish modulini tekshiring. Dastur fayllari yetishmasa, o‘sha versiyadagi Setup orqali tiklash yoki texnik yordam talab qilinishi mumkin. O‘yinchi sozlamalari PlayerData ichida saqlanadi.

## Tarqatishdan oldingi sinov

- Sovuq yuklash, qayta kirish va internet yo‘q paytda LAN orqali kassa bilan aloqa. Ish stoli, Start va vazifalar paneli bir lahzaga ham ko‘rinmasligini real ekranda tekshiring.
- LAN uzilishi, kassa o‘chiq bo‘lishi va qayta ulanish. Tasdiqlanmagan rejimda Windows o‘zicha ochilmasin.
- Steam va mahalliy o‘yin, to‘liq ekran, o‘yindan chiqish, bar, hisob, seans yakuni va qaytim. O‘yindan keyin katalog qaytsin.
- Noto‘g‘ri parol, to‘g‘ri parol, texnik xizmat, ochiq hujjat, chiqishni bekor qilish va qayta kirish. Alohida administratorning odatiy ish stoli saqlansin.
- Parol yangilanishi, stol sozlamalarining qayta yuklashdan so‘ng saqlanishi, klient yangilanishi va uninstall. Oddiy hisobda avtomatik yangilanishga yozish huquqi yetmasa, administrator yordamida Setup orqali yangilang.
- O‘yin va launcherlarning fayl tanlash oynalari alohida sinovdan o‘tsin. Windows interfeysini almashtirish barcha boshqa dasturlarni cheklamaydi. Faqat tasdiqlangan ilovalarni ishga tushirish talab qilinsa, klubning Windows ilova nazorati siyosati ham kerak.

Har bir band tasdiqlanmaguncha ishlab turgan klubga tarqatmang.
