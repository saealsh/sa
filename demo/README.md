# Call Intelligence Engine — Demo UI

واجهة HTML/CSS/JS للنظام، مربوطة بـ FastAPI backend.

## الميزات

✅ **اتصال حقيقي بـ FastAPI** — يستهلك `/api/v1/...` على الخادم
✅ **fallback تلقائي للديمو** — إذا الـ API غير متاح، يعمل في وضع offline
✅ **مؤشّر حالة الاتصال** — يظهر `LIVE` (أخضر) أو `OFFLINE` (برتقالي)
✅ **صفحة `reviews.html` جديدة** — للتدقيق البشري على الكيانات المستخرجة
✅ **رفع حقيقي** — يربط ملفات الصوت بـ pipeline الـ backend

## التشغيل

### الخطوة 1: شغّل الـ API backend

```bash
# من جذر المشروع (cie/)
python scripts/run_api.py
```

سيستمع على `http://localhost:8000`.

### الخطوة 2: افتح الديمو

FastAPI يخدم ملفات الديمو تلقائياً على `/`:

```
http://localhost:8000/index.html
```

### الخطوة 3: راقب المؤشّر

في الزاوية العلوية اليسرى:
- 🟢 **LIVE** — متصل بالـ API
- 🟠 **OFFLINE** — يستخدم بيانات الديمو المحلية

## الصفحات

| الصفحة | يستهلك من API |
|--------|---------------|
| `index.html` | `/stats`, `/calls?limit=5` |
| `calls.html` | `/calls`, `/calls/{id}`, `/calls/{id}/entities` |
| `uploads.html` | `POST /uploads` |
| `graph.html` | `/graph` |
| `speakers.html` | `/speakers`, `/speakers/{id}` |
| **`reviews.html`** | `/reviews/pending`, `POST /calls/{id}/reviews/{eid}` |
| `reports.html` | `/reports/summary` |

## ربط بـ API على خادم بعيد

```javascript
// في console المتصفح
CIE_API.setBaseUrl('https://api.example.com/api/v1');
```

أو قبل تحميل `api-client.js`:

```html
<script>window.CIE_API_URL = 'https://api.example.com/api/v1';</script>
<script src="assets/shared.js"></script>
<script src="assets/api-client.js"></script>
```

## بنية الملفات

```
demo/
├── index.html              لوحة التحكم
├── calls.html              قائمة وتفاصيل المكالمات
├── uploads.html            رفع ملفات صوتية
├── graph.html              شبكة المعرفة
├── speakers.html           إدارة المتحدثين
├── reviews.html            ⭐ التدقيق البشري (جديد)
├── reports.html            التقارير
├── README.original.md      توثيق الديمو الأصلي
└── assets/
    ├── styles.css          التنسيقات
    ├── shared.js           UI helpers
    └── api-client.js       ⭐ الاتصال بـ FastAPI
```
