# Softech Play — Telegram orqali bron

Softech Play har bir klubda dastlab o‘chiq. Mijoz bir yoki bir nechta PC uchun vaqt tanlaydi va klub belgilagan depozitni uning kartasiga o‘tkazadi. Klub xodimi bank tarixini tekshirgach bronni tasdiqlaydi. Bot bank hisobiga ulanmaydi. U to‘lovni qabul qilmaydi yoki qaytarmaydi.

## QR orqali bitta klubni ochish

- Klubga tegishli A4 plakatda `https://t.me/softechplay_bot?startapp=club_22` ko‘rinishidagi havolani ishlating. 22 o‘rniga bulutdagi klub raqamini yozing. QR ichida faqat ochiq raqam bo‘ladi.
- Chop etishdan oldin @BotFather ichida @softechplay_bot uchun **Main Mini App** yoqilganini va manzili `https://softech-game-club.vercel.app/play/` ekanini tekshiring. Chat menyusini sozlash bu bosqichni bajarmaydi. [Telegram qo‘llanmasi](https://core.telegram.org/bots/webapps#launching-the-main-mini-app).
- Telegram `start_param` yoki `tgWebAppStartParam` yuboradi. Klub ochiq bo‘lsa, vaqt va PC tanlash oynasi chiqadi. Klub oflayn bo‘lsa, **Qayta tekshirish** o‘sha klubni qayta qidiradi. **Barcha klublar** tugmasi ro‘yxatga qaytaradi.
- Eski `?start=club_22` kodlari avval chatni ochadi. **Start** bosilgach kelgan xabardagi klub raqamli tugmani bosing. Umumiy pastki menyu klub raqamini uzatmaydi. Bevosita Mini App’ni ochish uchun eski QR rasmini almashtiring.
- Mini App yangilanganidan so‘ng telefon kamerasida bosma nusxani skanerlang. Telegram ilovani ochishga ruxsat so‘rashi mumkin. Klub nomi, raqami va PC ro‘yxatini tasdiqlamaguncha plakatni ommaviy chop etmang.

## v1.3.25 dan yangilash

Oldin bronni yoqqan va Telegramga vakolatli xodimni ulagan kassalar avvalgi ulanish bilan bron qabul qilishda davom etadi. Yangilash mavjud to‘lov so‘rovlarini saqlaydi. Kassa birinchi marta yangilanganda ulangan vakolatli xodimlarga avtomatik sinov xabari yuboriladi. Qayta ishga tushirish yangi sinov yaratmaydi. Klub telefoni va manzilini keyin kiriting. Xodim almashsa, yangi ulanish tekshiruvdan o‘tishi kerak. Yangi klubni e’lon qilish uchun aloqa ma’lumotlari va tekshirilgan Telegram hisobi zarur.

## Bot va klubni ulash

1. [@softechplay_bot](https://t.me/softechplay_bot) mijoz va xodimlar uchun. Klub litsenziyasini faollashtiruvchi bot alohida qoladi. Mijoz **Start → Bron qilish** tugmasini bosadi. Mini App manzili `https://softech-game-club.vercel.app/play/`.
2. Vercel Production muhitida `SOFTECH_BOOKING_BOT_TOKEN` maxfiy sozlamasi kerak. Faqat Production build vaqtida `src/services/bookingSetup.js` bot nomini, webhook va menyuni tekshiradi. Begona bot yoki boshqa webhook aniqlansa sozlash to‘xtaydi. Tokenni Git, kassa va brauzer kodiga qo‘ymang. Preview’da jonli botni sozlamang. Token almashtirilsa eski mijozning klubdagi bron tarixi yangi identifikator bilan topilmasligi mumkin.
3. Bulutda mavjud `migrations/20261031_mobile_relay.sql` sxemasi kerak. Bot statistikasi uchun alohida `migrations/20261224_booking_audience.sql` migratsiyasini sinov bazasida bajaring. Statistika ishlamasa ham bron qabul qilish va kassadagi ruxsat tekshiruvi davom etadi. Avval yangi bulut kodini, so‘ng yangilangan kassani sinovga qo‘ying. Kassa ishga tushganda lokal SQLite sxemasi yangilanadi. Teskari versiyaga qaytishdan oldin kartali bronlar va qaytimlar mosligini tekshiring.
4. Egasi yoki seans boshqarish huquqi bor administrator botga shaxsiy chatda Start bosadi. Kassada **Band qilingan → Telegramni ulash va to‘lov sozlamalari → Ulash kodi olish** ni tanlaydi. Mini App ichida **Profil → Klub xodimi sifatida ulanish** bo‘limiga klub raqamini va 10 daqiqalik bir martalik kodni kiritadi. Har bir xodim o‘z kassa hisobi bilan ulansin. Xodim ketganda hisobni uzing yoki huquqini olib tashlang.
5. Ulanishdan keyin bot sinov xabari yuboradi. Avval ulangan xodim kassada **Sinov xabarini yuborish** ni bosadi. Telegram xabarni qabul qilganda kassa tasdiqlangan xodimlar sonini ko‘rsatadi. Xodim o‘z chatiga xabar kelganini ham tekshirsin.
6. Klub egasi kassada klub telefonini +998 bilan, to‘liq manzilni, 16 raqamli qabul kartasini, karta egasini va har bir PC uchun depozitni so‘mda kiritadi. Rekvizitni bank ilovasida tekshirib, **Klubni ro‘yxatga chiqarish** ni yoqadi. Karta raqami lokal bazada saqlanadi va to‘lov oynasida mijozga ko‘rsatiladi. Baza va zaxira nusxalariga kirishni cheklang. CVV, amal muddati, PIN va SMS kodi so‘ralmaydi.
7. Xabar yetib kelishi, kompyuterning bo‘shligi, karta nomi va bank operatsiyasi raqamini sinov klubida tekshiring. Kassa yoki Telegramdagi navbatdan tasdiqlang. Real pul ishlatishdan avval hisob-kitob va qaytarish tartibini klub bilan kelishib oling.

Yangilanishdan keyin xodimga sinov xabari yetkazilmaguncha yoki telefon va manzil saqlanmaguncha kassa yangi onlayn bronlarni qabul qilmaydi. Amaldagi bronlar va bank tekshiruvlari kassada qoladi. Botga yuborishning uchta urinishi javobsiz qolsa kassa o‘sha xodimga qayta sinov yuboradi. Boshqa tasdiqlangan xodim bo‘lmasa, yangi depozitlar vaqtincha to‘xtaydi. Ulanish tiklanganda navbatdagi to‘lovlar bo‘yicha xabarlar qayta yuboriladi.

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
- Mijoz xabar bergach so‘rov kassada qoladi. Yangi xabarda kassa belgisi va eslatma chiqadi. Ovoz brauzer ruxsat berganda ishlaydi. **Botga yuborildi** belgisi Telegram qabul qilganini anglatadi. Xodim xabarni o‘qiganini alohida tekshiring. Bot ulangan xodimlarga PC, vaqt, summa va yuboruvchi kartaning oxirgi raqamlarini yuboradi. Xabar yetib bormasa, kassa qayta urinadi. Xodim Telegramdagi **To‘lovni tekshirish** tugmasi orqali yoki kassada qaror qiladi. Bankdagi haqiqiy tushum, vaqt, yuboruvchi va summani tekshiring. 5–64 belgili bank operatsiyasi ID sini kiriting. Bitta klubda shu ID qayta qabul qilinmaydi.
- O‘z vaqtida xabar berilgan, hali tasdiqlanmagan oddiy va VIP so‘rovda joy faqat boshlanish vaqtigacha saqlanadi. So‘ng joy bo‘shaydi, kassir bank tekshiruvini yakunlaguncha ariza navbatda qoladi. Pul avtomatik qaytarilmaydi.
- Tasdiqlashda bandlik qayta tekshiriladi. Kassa band qilgan stolni onlayn so‘rov egallamaydi. Tushum bo‘lmasa **Pul tushmagan** ni tanlang. Pul tushib, vaqt o‘tgan yoki joy band bo‘lsa, mijozga pulni bank orqali qaytargandan keyingina **Pulni qaytardim** ni belgilang. Xabar berilgan, tekshirilmagan o‘tkazma hisobda tushum bo‘lmaydi.
- Tasdiqlanganda bron va karta depoziti bitta tranzaksiyada saqlanadi. Mijoz holatni **Bronlarim** bo‘limidan tekshiradi. Yangi qurilmada o‘sha Telegram hisobidan kiring. Oldin murojaat qilgan klublar **Bronlarim** bo‘limida chiqadi. Har bir klub uchun oxirgi 30 ta so‘rovni ko‘rish mumkin. Seansni kassir boshlaydi, qo‘shimcha summa alohida olinadi. Bekor qilish, kelmaslik yoki ortiqcha depozitda kartaga qaytim alohida tasdiqlanadi.
- Yangilanishdan keyin mijoz **O‘tkazdim** tugmasini bosganda kassa imzosi tekshirilgan Telegram chat raqamini qaror va xabar yuborish uchun saqlaydi. Tasdiq, rad etish yoki pulni qaytarish xabari tranzaksiya bilan navbatga qo‘yiladi. Bot tasdiq xabarida bron raqami, klub, PC, vaqt, depozit, manzil va telefonni ko‘rsatadi. Xabar jo‘natilgach yoki yuborish muddati tugagach navbatdagi chat raqami tozalanadi. Urinishlar 7 kungacha davom etadi. Oldingi so‘rovlarga xabar orqaga qarab yuborilmaydi.
- Kassa bilan aloqa uzilganda Mini App Telegram hisobini bulut orqali tekshira olsa, shu qurilmadagi oxirgi holatni saqlangan vaqti bilan ko‘rsatadi. 7 kundan eski nusxa ko‘rsatilmaydi. Karta, mijoz telefoni va bank raqami bu nusxaga kiritilmaydi. Telegramdagi tasdiq avvalgi holatni ko‘rsatadi. Joriy holatni kassadan aniqlang va pulni qayta yubormang.
- **Klubni ro‘yxatga chiqarish** ni o‘chirish yangi arizalarni to‘xtatadi. Mavjud so‘rovlarni kassadan yakunlang. Tekshirilayotgan o‘tkazmalar tugamaguncha qabul kartasini almashtirish bloklanadi.

## Seansni ochish va eslatmalar

Kassada bron vaqtidan 15 va 5 daqiqa oldin eslatma chiqadi. Vaqt yetganda ovozli xabar va amallar oynasi ko‘rinadi. Ovoz uchun kassa oynasi bilan kamida bir marta ishlangan va Windows ovozi yoqilgan bo‘lishi kerak. Bir nechta stol kutayotgan bo‘lsa **Keyingisi** tugmasidan foydalaning. Eslatmani yopish bronni bekor qilmaydi. **5 daqiqadan keyin eslatish** kutish muddatini uzaytirmaydi. Shu sababli 5 daqiqa yoki undan kam qolsa bu tugma ko‘rinmaydi.

**Mijoz keldi** tugmasi hisob oynasini ochadi. Klient faqat xodim tasdiqlaganidan keyin ochiladi. Masalan, 16:00–18:00 bron uchun 15:55 da kelgan mijozga **18:00 gacha** yoki **120 daqiqa** tanlanadi. Ikkinchi holda 15:55 da tasdiqlangan seans 17:55 da tugaydi. Tugash vaqti va qo‘shimcha to‘lovni tasdiqlashdan oldin ko‘ring. PC band bo‘lsa avvalgi seans avtomatik yopilmaydi.

Mini App’da **VIP Postpaid** tanlansa, mijoz faqat boshlanish vaqtini belgilaydi. Tanlangan xonada VIP ruxsati va tarif bo‘lishi shart. Keyingi tasdiqlangan broni mavjud kompyuter VIP uchun ochilmaydi. Tasdiqlangan VIP bron avtomatik bekor bo‘lguncha, xodim bekor qilguncha yoki ochilgan VIP seansi tugaguncha PC boshqa keyingi bronlarga yopiq. VIP uchun soatlik narx boshlanish vaqtiga tegishli. Yakuniy summa amaldagi VIP tarif bo‘yicha seans ochilgan paytdan hisoblanadi. Bar hisobi qo‘shilib, depozit bir marta ayriladi. VIP seansni kassir yopadi.

## Guruhlar va PC almashtirish

- Depozit har bir PC uchun belgilanadi. Masalan, ikkita PC uchun 20 000 so‘mdan jami 40 000 so‘m bitta o‘tkazma bilan to‘lanadi. Xodim bankdagi tushumni bir marta tekshiradi. Har bir PC uchun alohida bron va uning depoziti saqlanadi. Bitta PC band bo‘lib qolsa, so‘rov qisman tasdiqlanmaydi.
- Xaritada yoki ro‘yxatda bir nechta bo‘sh PC’ni ketma-ket bosib tanlang. Tanlovni bekor qilish uchun shu PC’ni yana bosing.
- Kassada **Band qilingan → Mijoz keldi · Erta ochish** orqali 5 daqiqadan ham oldin boshlash mumkin. Masalan, 17:00–19:00 bronni 16:37 da 120 daqiqaga ochsangiz 18:37 da tugaydi. **19:00 gacha** tanlansa, 143 daqiqa uchun amaldagi tarif hisoblanadi. Mijoz bilan vaqt va narxni kelishib oling.
- Kassa yoki mobil boshqaruvda bitta stol uchun **PC almashtirish**, guruh uchun **Tanlash va ko‘chirish** tugmasini bosing. Faqat o‘zgartiriladigan stollarni belgilab, har biriga alohida PC tanlang. **Faqat bronni ko‘chirish** vaqt va depozitni saqlaydi. Seans ochilmaydi, pul olinmaydi va qaytim berilmaydi.
- **Tanlanganlarni hozir ochish** bilan masalan, 16:28 da PC-01 va PC-02 dagi bronlarni PC-03 va PC-04 ga ko‘chirib ochish mumkin. Avvalgi o‘yinlar davom etadi. Belgilanmagan bronlar o‘zgarishsiz qoladi. **Hisobni tekshirish** ni bosib xona tarifini, har bir depozit va qo‘shimcha to‘lovni ko‘ring. VIP yakuniy hisobi seans yopilganda chiqadi. Qaytimlar amalda berilgach alohida tasdiqlanadi.
- Tasdiqlashda bandlik va hisob yana tekshiriladi. Tanlanganlardan biri o‘tmasa, butun amal bekor qilinadi. Ro‘yxatni yangilab qayta tekshiring. Mijoz **Bronlarim** bo‘limida yangilangan stol va seans holatini ko‘rishi mumkin.

## Mahalliy tekshiruv

Node.js 22 bilan loyiha ildizida quyidagi buyruqlarni ishlating. Brauzer sinovi boshqa kassa UI sinovlari kabi Edge va `.tools/browser-test` ichidagi Playwright’dan foydalanadi. Sinovlar vaqtinchalik bazalar, sun’iy rekvizit va Telegram imzosidan foydalanadi.

```powershell
node scripts/sync-cloud.mjs --check
node --test tests/booking-sales-readiness.test.mjs tests/booking-audience.test.mjs tests/online-booking.test.mjs tests/booking-funds.test.mjs tests/booking-moves.test.mjs tests/mobile-relay.test.mjs tests/startup.test.mjs
node tests/online-miniapp-browser.mjs
node tests/booking-ui-browser.mjs
```

## Softech Play umumiy xabarlari

Faqat `SOFTECH_BOOKING_STATS_ADMIN_ID` egasi botning shaxsiy chatida tarqatishni boshqaradi. Klub administratorlariga bu huquq berilmaydi.

1. `/xabar` yuboring. Keyin matn, bitta rasm yoki video yuboring. Rasm yoki video izohi saqlanadi. Albom qo‘llanmaydi.
2. Bot qaytargan nusxani va oluvchilar sonini tekshiring. Nusxani tarqatish tugaguncha o‘chirmang.
3. 15 daqiqa ichida bot bergan bir martalik `/yubor_…` buyrug‘ini bosing. Tasdiqlashdan oldin `/bekor` bilan to‘xtatish mumkin.
4. `/natija` natijani ko‘rsatadi va uzilib qolgan tarqatishni davom ettiradi. Telegram qabul qilgani xabar o‘qilganini anglatmaydi. Natijasi noma’lum xabarlar takror yuborilmaydi.

Yangi oluvchilar `/start` bosganda qo‘shiladi. Ilgari bosganlar tasdiqlangan Mini App orqali qayta kirsa ham qo‘shiladi. `/stop` manzilni olib tashlaydi. Faqat yangi `/start` orqali qayta obuna bo‘lish mumkin. Bron bildirishnomalari alohida ishlaydi.

Avval `migrations/20261226_booking_broadcast.sql` ni qo‘llang. Telegram manzili shifrlanadi. Xabar matni va media fayllari bazaga yozilmaydi. `SOFTECH_BOOKING_STATS_KEY` belgilanmagan bo‘lsa, bot tokeni ishlatiladi. Kalitni almashtirishdan oldin qayta shifrlashni rejalashtiring. Sinov uchun `node --test tests/booking-broadcast.test.mjs` ishlating.
## Xaritadan joy tanlash

Bron uchun vaqtni tanlang. Bir xil nomli xonalarni raqami bilan ajrating. **Xarita** ko‘rinishida xonaning chizilgan chegarasi va kompyuterlar joylashuvi ko‘rinadi. Xaritani surish, kattalashtirish va **Ro‘yxat**ga o‘tish mumkin. Xaritadan ro‘yxatga o‘tganda tanlangan PC’lar saqlanadi.

Yangilangan kassa va Mini App bir xil xona raqami va koordinatalardan foydalanadi. Nol koordinata saqlanadi. Koordinata yo‘q bo‘lsa eski panjara ishlatiladi. Chizma yetishmasa yoki PC’lar ustma-ust tushsa ro‘yxat qoladi.
Yangi versiyada PC tanlash va bron so‘rovini yuborish oralig‘ida PC boshqa xonaga ko‘chirilsa, xaritani yangilab, PC’ni qayta tanlang. To‘lov so‘rovidan keyin ham shu holat yuz bersa, hatto xonalarning nomi bir xil bo‘lsa ham, tasdiqlash to‘xtaydi. Avval mijoz bilan kelishing. Eski versiyada saqlangan so‘rovda xona raqami bo‘lmasa, avvalgi nom va PC bo‘yicha tekshiruv saqlanadi.
