# علي عمرون للموبيليا — الموقع ولوحة التحكم

الموقع ثابت (HTML/CSS/JS) + API على Cloudflare Pages Functions + قاعدة بيانات Cloudflare D1.

## البنية
- `index.html` — الصفحة العامة + لوحة التحكم (تتصل بـ `/api`).
- `functions/api/[[path]].js` — كل الـAPI (تسجيل/دخول، إعدادات، أنواع خشب، صور، رفع الصور).
- `assets/seed/` — الصور الافتراضية الستة اللي بتتحمّل أول مرة في قاعدة البيانات.

## قاعدة البيانات (D1)
- Database: `amrooon-db`
- ID: `9e92614f-6899-40b1-816f-3d68a3202896`
- Binding في مشروع Pages: `DB` (production)
- الجداول بتتعمل تلقائيًا أول طلب، والبيانات الافتراضية بتتحمّل مرة واحدة.

## المشرف
أول حساب يسجّل من الموقع بيبقى مشرف تلقائيًا (role = admin). أي حساب بعده role = user ومش بيقدر يعدّل.

## النشر
- أي push على `main` بيرفع الموقع على Cloudflare Pages (مشروع `amrooon`).
- أو نشر مباشر: `npx wrangler pages deploy dist --project-name amrooon --branch main`
