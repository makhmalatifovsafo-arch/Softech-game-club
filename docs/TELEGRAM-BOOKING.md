# Softech Play — Telegram orqali bron

Softech Play har bir klubda dastlab o‘chiq. Mijoz bir yoki bir nechta PC uchun vaqt tanlaydi va klub belgilagan depozitni uning kartasiga o‘tkazadi. Klub xodimi bank tarixini tekshirgach bronni tasdiqlaydi. Bot bank hisobiga ulanmaydi. U to‘lovni qabul qilmaydi yoki qaytarmaydi.

## Bot va klubni ulash

1. [@softechplay_bot](https://t.me/softechplay_bot) mijoz va xodimlar uchun. Klub litsenziyasini faollashtiruvchi bot alohida qoladi. Mijoz **Start → Bron qilish** tugmasini bosadi. Mini App manzili `https://softech-game-club.vercel.app/play/`.
2. Vercel Production muhitida `SOFTECH_BOOKING_BOT_TOKEN` maxfiy sozlamasi kerak. Faqat Production build vaqtida `src/services/bookingSetup.js` bot nomini, webhook va menyuni tekshiradi. Begona bot yoki boshqa webhook aniqlansa sozlash to‘xtaydi. Tokenni Git, kassa va brauzer kodiga qo‘ymang. Preview’da jonli botni sozlamang. Token almashtirilsa eski mijozning klubdagi bron tarixi yangi identifikator bilan topilmasligi mumkin.
3. Bulutda mavjud `migrations/20261031_mobile_relay.sql` sxemasi kerak. Bot statistikasi uchun alohida `migrations/20261224_booking_audience.sql` migratsiyasini sinov bazasida bajaring. Statistika ishlamasa ham bron qabul qilish va kassadagi ruxsat tekshiruvi davom etadi. Avval yangi bulut kodini, so‘ng yangilangan kassani sinovga qo‘ying. Kassa ishga tushganda lokal SQLite sxemasi yangilanadi. Teskari versiyaga qaytishdan oldin kartali bronlar va qaytimlar mosligini tekshiring.
4. Egasi yoki seans boshqarish huquqi bor administrator botga shaxsiy chatda Start bosadi. Kassada **Band qilingan → Telegramni ulash va to‘lov sozlamalari → Ulash kodi olish** ni tanlaydi. Mini App ichida **Profil → Klub xodimi sifatida ulanish** bo‘limiga klub raqamini va 10 daqiqalik bir martalik kodni kiritadi. Har bir xodim o‘z kassa hisobi bilan ulansin. Xodim ketganda hisobni uzing yoki huquqini olib tashlang.
5. Klub egasi kassada o‘zining 16 raqamli qabul kartasi, karta egasi va qat’iy depozitni so‘mda kiritadi. Rekvizitni bank ilovasida tekshirib, **Klubni ro‘yxatga chiqarish** ni yoqadi. Karta raqami lokal bazada saqlanadi va to‘lov oynasida mijozga ko‘rsatiladi. Baza va zaxira nusxalariga kirishni cheklang. CVV, amal muddati, PIN va SMS kodi so‘ralmaydi.
6. Xabar yetib kelishi, kompyuterning bo‘shligi, karta nomi va bank operatsiyasi raqamini sinov klubida tekshiring. Kassa yoki Telegramdagi navbatdan tasdiqlang. Real pul ishlatishdan avval hisob-kitob va qaytarish tartibini klub bilan kelishib oling.

## Telegram foydalanuvchilari va xodimlar

**Super Admin → Analitika → Telegram · Softech Play** bo‘limida jami hisoblar, bugungi faollik, oxirgi 7, 30 yoki 90 kundagi faol va yangi hisoblar chiqadi. Kun Toshkent vaqti bilan 00:00 da boshlanadi. Bitta Telegram hisobi turli qurilma yoki klublarda bir marta sanaladi. Bu joriy obunachilar yoki bronlar soni emas. Ilova ochilishi Telegram imzolagan kirish vaqti bo‘yicha hisoblanadi. Faqat tizim ulanganidan beri kuzatilgan hisoblar kiradi.

- Mijoz ilovani ochadi va klub tanlaydi. Xodim ham o‘yinchi sifatida bron qila oladi. **Profil → Klub xodimi sifatida ulanish** orqali 10 daqiqalik kodni kiritsa, bog‘langan klubi va to‘lovlar tugmasi chiqadi. Bir nechta klubga ulanish uchun har bir kassadan alohida kod olinadi.
- Kassa har safar xodimning rol va ruxsatini tekshiradi. Bulutdagi ko‘rsatkichlar kirish huquqi bermaydi. Xodim o‘zgarganda kassadagi Telegram bog‘lanishini uzing. Oldin bog‘langan hisob yangi versiyada to‘lovlar oynasini ochishi bilan ro‘yxatga qo‘shiladi. Aloqa yo‘q paytda hisobotda oxirgi sinxronlangan rol qoladi.
- Jami sonda ustuvorlik klub egasi, administrator, xodimga bog‘lanmagan Mini App foydalanuvchisi va faqat /start bosgan hisob tartibida. Mijoz sanalishi uchun albatta bron qilishi shart emas. Ikki xil Telegram hisobi ikki foydalanuvchi deb olinadi.
- `/stat` va `/stat 2` foydalanuvchilarni 25 tadan, `/stat clubs` va `/stat clubs 2` faol litsenziyali klublarni 5 tadan ko‘rsatadi. Har bir klubda ikki xodimgacha ko‘rsatiladi. 24 soat va 30 kun so‘rov paytidan orqaga hisoblanadi. Klubga murojaat bron tasdiqlanganini anglatmaydi.
- `20261224_booking_audience.sql` dan so‘ng `migrations/20261225_booking_usernames.sql` ni qo‘llang. Vercel Production uchun `SOFTECH_BOOKING_STATS_ADMIN_ID` ga faqat bitta shaxsiy Telegram ID yozing. Sozlama bo‘sh bo‘lsa hisobot yopiq. Buyruq faqat o‘sha hisob bilan botning shaxsiy chatida ishlaydi.
- Statistikada Telegram username saqlanadi. Eski foydalanuvchilar /start bosganda yoki Mini App’ni qayta ochganda u yangilanadi. Klubga oxirgi tashrif vaqti yangi versiyadan boshlab yoziladi. Ism, telefon, karta va ochiq Telegram ID statistikada saqlanmaydi. Ishga tushirishdan oldin bulutda faqat server o‘qiydigan barqaror tasodifiy `SOFTECH_BOOKING_STATS_KEY` qo‘yish tavsiya etiladi. Aks holda identifikator token asosida yaratiladi. Kalit almashtirilsa eski va yangi hisoblar birlashmaydi.
- /start faqat shaxsiy chatda qayd etiladi. `/api/mobile/booking-start` Telegram [webhook](https://core.telegram.org/bots/api#setwebhook) so‘rovining maxfiy sarlavhasini tekshiradi. U alohida `SOFTECH_BOOKING_WEBHOOK_SECRET` orqali yoki bron botining tokenidan maxsus hisoblangan qiymat bilan ishlaydi. Oldingi xabarlar tarixi yuklanmaydi.

## Kundalik ish

- Ro‘yxatga onlayn bronni yoqqan, litsenziyasi faol va so‘nggi 35 soniyada javob bergan kassalar chiqadi. Belgilangan ish soatlari alohida yuritilmaydi. Klub yopilayotganda yangi so‘rovlarni o‘chirishi mumkin. Internet va ishlayotgan kassa kerak.
- Mijoz yaqin 7 kun uchun Toshkent vaqti bo‘yicha boshlanishni 15 daqiqalik qadamda tanlaydi. Bitta so‘rovdagi barcha PC uchun vaqt va seans turi bir xil. Tanlangan vaqt, xona, tarif va bandlik kassada tekshiriladi. Ko‘rsatilgan o‘yin narxi taxminiy, majburiy o‘tkazma faqat depozit miqdorida.
- Rekvizitlar 10 daqiqa yoki o‘yin boshlanguncha ko‘rinadi. Shu davrda boshqa onlayn so‘rov shu PC va vaqtga qabul qilinmaydi. Mijoz yuboruvchi kartaning oxirgi 4 raqamini kiritib **O‘tkazdim** ni bosadi. Muddat o‘tgach yangi pul yubormang. Avvalgi o‘tkazma haqida yana 24 soat ichida xabar berish mumkin. Kech xabar vaqtni band qilmaydi.
- Mijoz xabar bergach so‘rov kassada qoladi. Bot ulangan xodimlarga PC, vaqt, summa va yuboruvchi kartaning oxirgi raqamlarini yuboradi. Xabar yetib bormasa, kassa qayta urinadi. Xodim Telegramdagi **To‘lovni tekshirish** tugmasi orqali yoki kassada qaror qiladi. Bankdagi haqiqiy tushum, vaqt, yuboruvchi va summani tekshiring. 5–64 belgili bank operatsiyasi ID sini kiriting. Bitta klubda shu ID qayta qabul qilinmaydi.
- Tasdiqlashda bandlik qayta tekshiriladi. Kassa band qilgan stolni onlayn so‘rov egallamaydi. Tushum bo‘lmasa **Pul tushmagan** ni tanlang. Pul tushib, vaqt o‘tgan yoki joy band bo‘lsa, mijozga pulni bank orqali qaytargandan keyingina **Pulni qaytardim** ni belgilang. Xabar berilgan, tekshirilmagan o‘tkazma hisobda tushum bo‘lmaydi.
- Tasdiqlanganda bron va karta depoziti bitta tranzaksiyada saqlanadi. Mijoz holatni **Bronlarim** bo‘limidan tekshiradi. Yangi qurilmada avval o‘sha klubni tanlang. Seansni kassir boshlaydi, qo‘shimcha summa alohida olinadi. Bekor qilish, kelmaslik yoki ortiqcha depozitda kartaga qaytim alohida tasdiqlanadi.
- **Klubni ro‘yxatga chiqarish** ni o‘chirish yangi arizalarni to‘xtatadi. Mavjud so‘rovlarni kassadan yakunlang. Tekshirilayotgan o‘tkazmalar tugamaguncha qabul kartasini almashtirish bloklanadi.

## Seansni ochish va eslatmalar

Kassada bron vaqtidan 15 va 5 daqiqa oldin eslatma chiqadi. Vaqt yetganda ovozli xabar va amallar oynasi ko‘rinadi. Ovoz uchun kassa oynasi bilan kamida bir marta ishlangan va Windows ovozi yoqilgan bo‘lishi kerak. Bir nechta stol kutayotgan bo‘lsa **Keyingisi** tugmasidan foydalaning. Eslatmani yopish bronni bekor qilmaydi. **5 daqiqadan keyin eslatish** kutish muddatini uzaytirmaydi. Shu sababli 5 daqiqa yoki undan kam qolsa bu tugma ko‘rinmaydi.

**Mijoz keldi** tugmasi hisob oynasini ochadi. Klient faqat xodim tasdiqlaganidan keyin ochiladi. Masalan, 16:00–18:00 bron uchun 15:55 da kelgan mijozga **18:00 gacha** yoki **120 daqiqa** tanlanadi. Ikkinchi holda 15:55 da tasdiqlangan seans 17:55 da tugaydi. Tugash vaqti va qo‘shimcha to‘lovni tasdiqlashdan oldin ko‘ring. PC band bo‘lsa avvalgi seans avtomatik yopilmaydi.

Mini App’da **VIP Postpaid** tanlansa, mijoz faqat boshlanish vaqtini belgilaydi. Tanlangan xonada VIP ruxsati va tarif bo‘lishi shart. Keyingi tasdiqlangan broni mavjud kompyuter VIP uchun ochilmaydi. Tasdiqlangan VIP bron avtomatik bekor bo‘lguncha, xodim bekor qilguncha yoki ochilgan VIP seansi tugaguncha PC boshqa keyingi bronlarga yopiq. VIP uchun soatlik narx boshlanish vaqtiga tegishli. Yakuniy summa amaldagi VIP tarif bo‘yicha seans ochilgan paytdan hisoblanadi. Bar hisobi qo‘shilib, depozit bir marta ayriladi. VIP seansni kassir yopadi.

## Guruhlar va PC almashtirish

- Depozit har bir PC uchun belgilanadi. Masalan, ikkita PC uchun 20 000 so‘mdan jami 40 000 so‘m bitta o‘tkazma bilan to‘lanadi. Xodim bankdagi tushumni bir marta tekshiradi. Har bir PC uchun alohida bron va uning depoziti saqlanadi. Bitta PC band bo‘lib qolsa, so‘rov qisman tasdiqlanmaydi.
- Mini App yonma-yon joylarni xona xaritasi bo‘yicha taklif qiladi. Joylashuv ma’lumoti bo‘lmasa ketma-ket raqamlar haqiqiy qo‘shnichilikni kafolatlamaydi.
- Kassada **Band qilingan → Mijoz keldi · Erta ochish** orqali 5 daqiqadan ham oldin boshlash mumkin. Masalan, 17:00–19:00 bronni 16:37 da 120 daqiqaga ochsangiz 18:37 da tugaydi. **19:00 gacha** tanlansa, 143 daqiqa uchun amaldagi tarif hisoblanadi. Mijoz bilan vaqt va narxni kelishib oling.
- Kassa yoki mobil boshqaruvda bitta stol uchun **PC almashtirish**, guruh uchun **Tanlash va ko‘chirish** tugmasini bosing. Faqat o‘zgartiriladigan stollarni belgilab, har biriga alohida PC tanlang. **Faqat bronni ko‘chirish** vaqt va depozitni saqlaydi. Seans ochilmaydi, pul olinmaydi va qaytim berilmaydi.
- **Tanlanganlarni hozir ochish** bilan masalan, 16:28 da PC-01 va PC-02 dagi bronlarni PC-03 va PC-04 ga ko‘chirib ochish mumkin. Avvalgi o‘yinlar davom etadi. Belgilanmagan bronlar o‘zgarishsiz qoladi. **Hisobni tekshirish** ni bosib xona tarifini, har bir depozit va qo‘shimcha to‘lovni ko‘ring. VIP yakuniy hisobi seans yopilganda chiqadi. Qaytimlar amalda berilgach alohida tasdiqlanadi.
- Tasdiqlashda bandlik va hisob yana tekshiriladi. Tanlanganlardan biri o‘tmasa, butun amal bekor qilinadi. Ro‘yxatni yangilab qayta tekshiring. Mijoz **Bronlarim** bo‘limida yangilangan stol va seans holatini ko‘rishi mumkin.

## Mahalliy tekshiruv

Node.js 22 bilan loyiha ildizida quyidagi buyruqlarni ishlating. Brauzer sinovi boshqa kassa UI sinovlari kabi Edge va `.tools/browser-test` ichidagi Playwright’dan foydalanadi. Sinovlar vaqtinchalik bazalar, sun’iy rekvizit va Telegram imzosidan foydalanadi.

```powershell
node scripts/sync-cloud.mjs --check
node --test tests/booking-audience.test.mjs tests/online-booking.test.mjs tests/booking-funds.test.mjs tests/booking-moves.test.mjs tests/mobile-relay.test.mjs tests/startup.test.mjs
node tests/online-miniapp-browser.mjs
node tests/booking-ui-browser.mjs
```
