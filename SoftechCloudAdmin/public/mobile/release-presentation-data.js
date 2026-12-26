// These releases intentionally open without the full-screen presentation.
export const presentationlessReleases=['1.3.5','1.3.6','1.3.14','1.3.15','1.3.16','1.3.17','1.3.18','1.3.19','1.3.20','1.3.21','1.3.22','1.3.23','1.3.24','1.3.25','1.3.26'];
export const releaseNotes={
 '1.3.28':{
  title:'Klientlar uchun Windows va Softech Shell',
  intro:'Softech Game Club',
  slides:[
   {roles:['club_owner','manager'],icon:'▦',title:'Klientda ish muhitini tanlang',text:'Windows yoki RunPad ishlatayotgan bo‘lsangiz, Windows rejimini qoldiring. Softech Shell uchun oddiy o‘yinchi hisobida klient Setup orqali tayyorgarlikni tasdiqlang. Avval bitta bo‘sh PC’da sinang.',action:'Sozlamalar → Klient kompyuterlar'},
   {roles:['club_owner','manager','administrator'],icon:'✓',title:'Texnik xizmatga kirish',text:'Avval seansni yoping. Klientda Ctrl + Alt + Shift + F12 ni bosing. Admin parolini kiritib, «Texnik xizmat»ni tanlang. Ish tugagach hujjatlarni saqlang va «Softech’ga qaytish»ni bosing.',action:'O‘yinchi Windows hisobiga qayta kiring'},
   {roles:['club_owner','manager','administrator'],icon:'◇',title:'Seansni tayyor kompyuterga oching',text:'Texnik xizmatdagi PC yangi seans qabul qilmaydi. Boshqa stoldan seans ko‘chirish uchun ham xizmat tugashini kuting yoki boshqa bo‘sh PC tanlang.',action:'Klientda o‘yinlar oynasi qaytganini tekshiring'}
  ]
 },
 '1.3.27':{
  title:'O‘yinlar menyusi va kassa nazorati',
  intro:'Softech Game Club',
  slides:[
   {roles:['club_owner','manager'],icon:'▦',title:'Klientlarda o‘yinlar menyusi',text:'Yangilanishdan keyin Windows yoki RunPad avvalgidek ishlaydi. Softech menyusini tanlasangiz, bo‘sh kompyuterlarda katalog ochiladi. Band kompyuterlar joriy seans tugagach o‘tadi.',action:'Kassa → Sozlamalar → Klient kompyuterlar'},
   {roles:['club_owner','manager'],icon:'＋',title:'Yangi o‘yinni qanday qo‘shasiz?',text:'O‘yinni klientga o‘rnating. Steam va Games papkalari avtomatik tekshiriladi. Boshqa joyga o‘rnatgan bo‘lsangiz, manzilini kassada kiriting. Har qatorga bittadan papka yozing.',action:'Klient kompyuterlar → Saqlash va qayta qidirish'},
   {roles:['club_owner','manager'],icon:'◇',title:'Zalni o‘z shaklida chizing',text:'Pero bilan xona burchaklarini belgilang. PC kartasi to‘liq xona ichida turishi kerak. Xaritani saqlashdan oldin har bir xonaga mos tarifni tekshiring.',action:'Kassa → Tartibni tahrirlash'},
   {roles:['club_owner','manager','administrator'],icon:'✓',title:'Buyurtmani tekshirib qabul qiling',text:'Klientdan buyurtma kelganda PC raqami, mahsulot va to‘lov usulini tekshiring. Seansni yopishda oldin to‘langan bar summasini ikkinchi marta olmang.',action:'Kassa → Buyurtmalar'},
   {roles:['club_owner','manager','administrator'],icon:'≡',title:'Smenani yopishda naqd pulni sanang',text:'Kassada bor naqd pulni kiriting. Dastur uni hisobdagi summa bilan solishtirib, kamomad yoki ortiqchani ko‘rsatadi. Farq bo‘lsa, sababini izohda yozing.',action:'Kassa → Smenani yopish'}
  ]
 },
 '1.3.13':{
  title:'Kassaga kirish va yangilanish',
  intro:'Kirishdagi muammo sababini ko‘ring va klub ma’lumotlarini saqlagan holda qayta tekshiring.',
  slides:[
   {roles:['club_owner','manager','administrator'],icon:'✓',title:'Litsenziyani qayta tekshirish',text:'Obuna uzaytirilgach server tasdiqlangan yangi muddatni qabul qiladi. Kirish oynasida muammo qolsa, diagnostikani oching va kerak bo‘lsa tiklash so‘rovini yuboring.',action:'Kirish oynasi → Diagnostika'},
   {roles:['club_owner','manager','administrator'],icon:'↓',title:'Uzilgan yuklash qayta boshlanadi',text:'Aloqa uzilsa dastur yana urinadi. Yuklash manbasi ruxsat bersa fayl qolgan joyidan davom etadi. Yangilash uchun faol seanslar tugashini kuting.',action:'Kassa → Yangilanish'}
  ]
 },
 '1.3.12':{
  title:'Guruhli bron va aniq hisob',
  intro:'Bir nechta kompyuter uchun bron va depozitni bir joyda boshqaring.',
  slides:[
   {roles:['club_owner','manager','administrator'],icon:'▦',title:'Bitta depozit — bir nechta kompyuter',text:'Bron uchun kompyuterlarni tanlab, umumiy depozitni kiriting. Summa ular orasida teng taqsimlanadi. Har bir kompyuterning o‘z tarifi saqlanadi, oldindan olingan pul hisobdan ayriladi.',action:'Server → Band qilingan · Mobil administrator → Bronlar'},
   {roles:['club_owner','manager','administrator'],icon:'₴',title:'Qaytim va qolgan to‘lov aniqroq',text:'Seans uzaytirilganda yoki tarif oralig‘i almashganda qaytim sotib olingan vaqt narxidan hisoblanadi. Guruhning umumiy hisobida oldindan to‘langan summa va yana olinadigan yoki qaytariladigan pul ko‘rinadi.',action:'Bron guruhi → Umumiy hisob · Yopish'},
   {roles:['club_owner','manager'],icon:'≡',title:'Bar to‘lovlari manbasi ajratiladi',text:'Bar mahsuloti naqd avans va karta orqali birgalikda to‘lansa, yangi savdoning har bir to‘lov ulushi hisobotda o‘z turida ko‘rinadi.',action:'Hisobot → To‘lovlar tafsiloti'}
  ]
 },
 '1.3.11':{
  title:'Bron va seans bir joyda',
  intro:'Mijoz kelguncha kompyuterni band qiling; hisob o‘yin boshlanganda yuradi.',
  slides:[
   {roles:['club_owner','manager','administrator'],icon:'◷',title:'Vaqtni oldindan band qiling',text:'Serverdagi «Band qilingan» bo‘limida kompyuter va vaqtni tanlang. Bron yaratish seansni boshlamaydi. Administrator telefondan ham bron qo‘sha oladi.',action:'Server → Band qilingan · Mobil administrator → Bronlar'},
   {roles:['club_owner','manager','administrator'],icon:'₴',title:'Depozit qayta olinmaydi',text:'Bronni to‘lovsiz yoki naqd/balans depoziti bilan yarating. «Mijoz keldi» bosilganda odatiy seans oynasi ochiladi va depozit hisobga olinadi. Bekor qilinganda balans avtomatik qaytadi; naqd qaytimni pulni bergach tasdiqlang.',action:'Bron → Mijoz keldi · Seans ochish'},
   {roles:['club_owner','manager','administrator'],icon:'⚙',title:'Bron qabulini boshqaring',text:'Mijozni necha daqiqa kutishni belgilang. Kerak bo‘lsa yangi bron qabulini vaqtincha to‘xtating — mavjud bron va qaytimlar ishlashda davom etadi. Clientdagi bron yozuvi uchun uning dasturini ham yangilang.',action:'Bron sozlamalari → Kutish vaqti / Yangi bron qabul qilish'}
  ]
 },
 '1.3.10':{
  title:'Aniq logo va qulay qo‘llanma',
  intro:'Server va client ko‘rinishi saytimizga moslandi.',
  slides:[
   {roles:['club_owner','manager','administrator'],icon:'✦',title:'Softech belgisi tiniqroq',text:'Server ochilganda va clientning qulflangan ekranida yangilangan logo ko‘rinadi. Yozuv va belgi katta ekranlarda ham aniq chiqadi. Clientdagi o‘zgarish uning dasturi yangilangandan keyin ko‘rinadi.',action:'Server va client → 1.3.10 versiyasi'},
   {roles:['club_owner','manager','administrator'],icon:'?',title:'Kerakli joyda qisqa yordam',text:'Seans, bar yoki tarif oynasidagi «?» belgisini bosing. Aynan shu funksiyani tushuntiradigan qisqa qo‘llanma yangi saytimizda ochiladi.',action:'Server → Kerakli oyna → ?'}
  ]
 },
 '1.3.9':{
  title:'Xonalarni o‘zingiz xohlagandek chizing',
  intro:'Serverdagi klubni sozlash oynasida xona chizish va tahrirlash qulayroq.',
  slides:[
   {roles:['club_owner','manager'],icon:'✎',title:'Pero bilan erkin xona shakli',text:'To‘rtburchak yoki Pero asbobini tanlang. Pero bilan burchaklarni birma-bir belgilang — L shaklidagi xonani ham chizish mumkin. Birinchi nuqtaga yoki «Xonani tugatish»ga bosing.',action:'Server → Sozlamalar → Klubni sozlash → Xonalar'},
   {roles:['club_owner','manager'],icon:'↔',title:'Burchagidan tortib moslang',text:'Xonani tanlab, tutqichlarini torting. Pero bilan chizilgan xonaga yangi burchak qo‘shish ham mumkin. + va − xaritani yaqinlashtiradi; Esc boshlangan chizish yoki tortishni bekor qiladi.',action:'Server → Klubni sozlash → Xonalar'}
  ]
 },
 '1.3.8':{
  title:'Tariflar va klubni sozlash tushunarliroq',
  intro:'Xona narxlari bitta joyda, sozlash oynalari esa soddaroq.',
  slides:[
   {roles:['club_owner','manager'],icon:'🕒',title:'Xona tariflari bitta joyda',text:'Xonani tanlab, vaqt oralig‘i, hafta kunlari va soatlik narxni o‘zgartiring. Oraliq qo‘shish va olib tashlash ham shu yerda. O‘zgarishlar «Tariflarni saqlash» bosilganda qo‘llanadi.',action:'Server → Sozlamalar → Dinamik tariflar'},
   {roles:['club_owner','manager'],icon:'🛠️',title:'Sozlash ustasi amaldagi narxlarni oladi',text:'Tugatilgan ustani qayta ochganda hozirgi xona tariflari ko‘rinadi. Kompyuterlar soni va yakuniy tekshiruv ham soddalashtirildi. Tariflarni o‘zgartirish uchun xonadagi faol seanslar tugashini kuting.',action:'Server → Sozlamalar → Klubni sozlash'},
   {roles:['club_owner','manager','administrator'],icon:'🎮',title:'VIP Postpaid uchun ortiqcha tugma yo‘q',text:'VIP Postpaid seansi yopilguncha davom etadi, shuning uchun unga «Vaqt qo‘shish» ko‘rsatilmaydi. Menejer VIP rejimini o‘chirib saqlasa, yangi VIP seans ochish ham to‘xtaydi.',action:'Server yoki mobil dastur → Kompyuterlar'},
   {roles:['club_owner','manager','administrator'],icon:'🖥️',title:'Kassa oynasini o‘zingizga moslang',text:'Serverdagi dastur oynasini cheti yoki burchagidan ushlab kattalashtirish va kichraytirish mumkin.',action:'Serverdagi dastur oynasining chetidan torting'}
  ]
 },
 '1.3.7':{
  title:'Klubni tayyorlash va o‘rganish osonroq',
  intro:'Server dasturida yangi sozlash ustasi, qisqa mashqlar va kerakli joyda yordam.',
  slides:[
   {roles:['club_owner','manager'],icon:'🛠️',title:'Yangi klubni bosqichma-bosqich sozlang',text:'Server dasturidagi usta xonalar, kompyuterlar va tariflarni ketma-ket tayyorlaydi. Ishni boshlashdan oldin barcha clientlar ulanishi va tariflar haftaning barcha soatlarini qoplashi tekshiriladi.',action:'Server → Sozlamalar → Klubni sozlash'},
   {roles:['club_owner','manager','administrator'],icon:'🎮',title:'Bosib ko‘rib o‘rganing',text:'Serverdagi qisqa tanishtirish seans, bar va yakuniy hisobni namuna bilan tushuntiradi. Mashqlar haqiqiy seans ochmaydi va pul hisobiga ta’sir qilmaydi. Keyinroq davom ettirish ham mumkin.',action:'Server → Sozlamalar → Qisqa tanishtirish'},
   {roles:['club_owner','manager','administrator'],icon:'❔',title:'Kerakli joyda qisqa yordam',text:'Serverdagi ayrim funksiyalar yonidagi «?» belgisi aynan shu funksiyani tushuntiradigan sahifani ochadi. Qisqa ko‘rsatmalar va misollar ishni tezroq tushunishga yordam beradi.',action:'Serverdagi «?» belgisini bosing'},
   {roles:['club_owner','manager'],icon:'📊',title:'Hisobot kassani kamroq kutdiradi',text:'Server statistikasi alohida hisoblanadi, tayyor natija esa qayta ishlatiladi. Katta hisobot ochilganda seans va savdo amallariga tushadigan yuk kamayadi.',action:'Server → Statistika'}
  ]
 },
 '1.3.4':{
  title:'Mobil boshqaruv tezroq va tushunarli',
  intro:'v1.3.4 da kundalik ish uchun nimalar yaxshilanganini ko‘ring.',
  slides:[
   {roles:['club_owner','manager','administrator'],icon:'✨',title:'Yangiliklar endi shu yerda',text:'Har yangi versiya birinchi ochilganda sizga kerakli o‘zgarishlarni qisqa va tushunarli ko‘rsatadi. Uni keyin ham qayta ochishingiz mumkin.',action:'Sozlamalar yoki Akkaunt → Versiya yangiliklari'},
   {roles:['club_owner','manager'],icon:'📊',title:'Mobil ma’lumotlar tezroq yangilanadi',text:'Kompyuterlar, kassa va bar ma’lumotlari serverdan bir vaqtda olinadi. Hisobot va klub holatini kutish vaqti qisqardi.',action:'Mobil dastur → Hisobot'},
   {roles:['administrator'],icon:'⚡',title:'Mobil amallar tezroq tasdiqlanadi',text:'Seans ochish, vaqt qo‘shish va boshqa mobil buyruqlarning server javobi tezroq telefonga qaytadi.',action:'Mobil dastur → Kompyuterlar'},
   {roles:['administrator'],icon:'🖥️',title:'Seans ochish qulayroq',text:'Mobil dasturdagi seans serverning haqiqiy tarifi va hisob-kitobi bilan ochiladi. Amal natijasi kelmaguncha takroriy buyruq yuborilmaydi.',action:'Kompyuter → Seans ochish'},
   {roles:['club_owner','manager'],icon:'🔄',title:'Klub holati ishonchliroq yetib boradi',text:'Ko‘p kompyuterli klublarda holat bulutga bitta paketda yuboriladi. Mobil va Super Admin panelidagi kechikish kamayadi.',action:'Mobil dastur → Kompyuterlar'},
   {roles:['club_owner','manager','administrator'],icon:'📱',title:'Telefon ekraniga to‘liq mos',text:'Dynamic Island, Android kamera maydoni va pastki boshqaruv chizig‘i hisobga olinadi. Tugmalar ekran chetida qolib ketmaydi.',action:'iPhone va Android uchun'}
  ]
 }
};
