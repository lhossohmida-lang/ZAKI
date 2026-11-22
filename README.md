# ShopPOS — نقطة بيع أوفلاين (Windows 7+)

Electron 22 · React 18 · TypeScript · SQLite (better-sqlite3 9.6.0) · واجهة عربية RTL · بدون إنترنت.

## الأوامر

| الأمر | ماذا يفعل |
|---|---|
| `npm install` | تثبيت (يجلب نسخة SQLite الجاهزة لـ Electron 22، بدون مترجم C++) |
| `npm run dev` | تطوير مع إعادة تحميل فورية (بيانات منفصلة في `%APPDATA%\ShopPOS-dev`) |
| `npm run build:win7` | يبني المثبّت `release\ShopPOS-Setup-<ver>-win7-ia32.exe` (32-bit، يعمل على 32 و 64 بت) |
| `npm run smoke` | اختبار القاعدة داخل Electron: 50 ألف منتج + 100 ألف بيع + قياس السرعة |
| `npm run e2e` | اختبار شامل للتطبيق المبني (46 فحصاً) على قاعدة مؤقتة |
| `npm run typecheck` | فحص الأنواع |
| `npm run icon` | يولّد `build/icon.ico` (16→256px) و `build/icon.png` من الشعار `build/icon-source.webp` |

اختبار النسخة المثبّتة 32-bit نفسها:
`$env:E2E_EXE='release/win-ia32-unpacked/ShopPOS.exe'; node scripts/e2e.mjs`

## البنية

```
electron/          العملية الرئيسية: SQLite، الصلاحيات، الطباعة، النسخ الاحتياطي
  db/              فتح القاعدة + الترحيلات (PRAGMA user_version)
  modules/         auth, products, sales, credit, purchases, money, employees, reports, print, backup
  ipc/registry.ts  كل قناة IPC تفحص الدخول + الصلاحية هنا (الحماية الحقيقية)
shared/            أنواع، صلاحيات، قالب الوصل → HTML (نفس الكود للمعاينة والطباعة)
src/               واجهة React (صفحات، جداول افتراضية مرقّمة)
scripts/           e2e، أيقونة، إصلاح Electron على Node 24
```

## ملاحظات مهمة

- **لا تحدّث** `electron` (22) ولا `better-sqlite3` (9.6.0) ولا `tailwindcss` (3): الإصدارات الأحدث لا تدعم ويندوز 7.
- البيانات: `%APPDATA%\ShopPOS\data\shop.db` — نسخ تلقائية يومية في `%APPDATA%\ShopPOS\backups` (آخر 10).
- `SHOPPOS_USER_DATA=<مجلد>` يشغّل البرنامج على مجلد بيانات آخر (اختبار / نسخة محمولة).
- شاشة سوداء على أجهزة ويندوز 7 قديمة: شغّل البرنامج مع `--disable-gpu`.
- المثبّت غير موقّع رقمياً → ويندوز قد يعرض تحذير SmartScreen («تشغيل على أي حال»).
- **ماسح الباركود** يعمل مهما كانت لغة لوحة المفاتيح (EN / FR AZERTY / AR): `src/lib/scanner.ts` يميّز المسح بسرعته (أسرع بكثير من الكتابة اليدوية) ويعيد بناء الرمز من الأزرار الفعلية (`KeyboardEvent.code`) بدل `&é"'(`. الكتابة العادية لا تُمسّ. المسح داخل خانة سعر/كمية يُلغى ويُضاف المنتج بدلاً منه.
- اختصار سطح المكتب وقائمة ابدأ باسم `shop` (`nsis.shortcutName`). اسم البرنامج الداخلي يبقى `ShopPOS` لأن مجلد البيانات مرتبط به.
