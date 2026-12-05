<div dir="rtl" align="center">
<img src="server/public/icon.svg" width="88" alt="סמל YTM Remote">
<h1>YTM Remote</h1>
<p><strong>המוזיקה שלך. המחשב שלך. השליטה שלך.</strong></p>
<p>שלט עצמאי ל־YouTube Music, ל־YouTube ול־Windows, עם אפליקציית אינטרנט הניתנת להתקנה בטלפון.</p>
<p><a href="README.md">English</a> · <a href="https://almogmaman12.github.io/Ytm-r/">האתר</a> · <a href="https://almogmaman12.github.io/Ytm-r/demo.html">הדגמה</a> · <a href="docs/INSTALL.md">התקנה</a></p>
<p><a href="https://github.com/almogmaman12/Ytm-r/actions/workflows/installation-compatibility.yml"><img alt="בדיקות תאימות" src="https://github.com/almogmaman12/Ytm-r/actions/workflows/installation-compatibility.yml/badge.svg?branch=main"></a> <a href="https://github.com/almogmaman12/Ytm-r/releases/latest"><img alt="גרסת תוסף" src="https://img.shields.io/endpoint?url=https%3A%2F%2Falmogmaman12.github.io%2FYtm-r%2Fbadges%2Fextension.json"></a> <a href="https://github.com/almogmaman12/Ytm-r/releases/tag/companion-channel"><img alt="גרסת Windows" src="https://img.shields.io/endpoint?url=https%3A%2F%2Falmogmaman12.github.io%2FYtm-r%2Fbadges%2Fcompanion.json"></a></p>
<a href="https://almogmaman12.github.io/Ytm-r/demo.html"><img width="850" src="https://almogmaman12.github.io/Ytm-r/social-preview.png" alt="תצוגה של ממשק האפליקציה"></a>
<p>צילומי מסך אמיתיים מהממשק, עם נתוני דוגמה בלבד.</p>
</div>

## מה אפשר לעשות?

- שליטה בנגן המוזיקה, חיפוש, ספרייה, תור, פלייליסטים, רדיו, טיימר שינה והגברת עוצמה.
- ממשק טלפון מותאם, בעברית ובאנגלית, עם מיני־נגן מתרחב, התאמה אישית, מכשירים מקושרים ונתוני האזנה אופציונליים.
- יומן Google אופציונלי, סנכרון לקריאה בלבד, תצוגת סדר יום, מטמון ותזכורות בהתאם להרשאות.
- Windows: עוצמת שמע, השתקה, התקן שמע, שליטה במדיה, פתיחה וסגירה של Chrome, לרבות פתיחה ממוזערת וכלי לשוניות בהתאם להרשאות.
- תצוגת קבצים לקריאה בלבד, מועדפים הנשמרים במחשב ותצוגת Word חיה כשנתמכת ומותרת במחשב.
- מנהל עדכונים, אבחון, חיבור מחדש ובדיקת גרסאות. עדכוני התוסף וה־Companion החתומים נפרדים.

## צילומי מסך

| נגן | שליטה במחשב | יומן |
|---|---|---|
| <img width="245" src="https://almogmaman12.github.io/Ytm-r/screenshots/playing.png" alt="נגן"> | <img width="245" src="https://almogmaman12.github.io/Ytm-r/screenshots/pc.png" alt="מחשב"> | <img width="245" src="https://almogmaman12.github.io/Ytm-r/screenshots/calendar.png" alt="יומן"> |

[הדגמה אינטראקטיבית ללא מחשב](https://almogmaman12.github.io/Ytm-r/demo.html) · [המחשה מונפשת אמיתית](https://almogmaman12.github.io/Ytm-r/walkthrough.gif)

## שלוש אפשרויות התקנה

| יכולת | Basic | OTA | Full |
|---|---|---|---|
| שליטה במוזיקה ואפליקציית טלפון | כן | כן | כן |
| יומן, Neon, נתוני האזנה (אופציונלי) | כן | כן | כן |
| כלי דפדפן בהרשאה מקומית | כן | כן | כן |
| עדכון קוד ידני בלבד בתוסף | כן | לא | לא |
| עדכון קוד OTA מהשרת המהימן | לא | כן | כן |
| הרשאת User Scripts | לא | כן | כן |
| Companion ושליטה ב־Windows | לא | לא | כן |
| קבצים ו־Word לקריאה בלבד | לא | לא | כן |
| ניהול עדכונים חתומים מרחוק | לא | לא | כן |

כל האפשרויות משתמשות באותו שרת ובאותו ממשק טלפון. אין להתקין Basic במקום תיקיית OTA קיימת. יכולות Windows ו־Word תלויות בהתקנה ובאישורים המקומיים.

## הורדות

| רכיב | קישור |
|---|---|
| Basic | ZIP מהשרת שלך בנתיב /downloads/basic-extension.zip |
| OTA | [ZIP חתום עדכני](https://github.com/almogmaman12/Ytm-r/releases/latest/download/extension.zip) |
| Windows | [App Installer](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/YtmCompanion.appinstaller) |
| תעודה להתקנה ראשונה | [תעודת המפרסם](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/publisher.cer) |

[גרסאות והורדות](https://almogmaman12.github.io/Ytm-r/releases.html) · [רשימת שינויים](CHANGELOG.md)

גרסת Latest ב־GitHub מיועדת לתוסף החתום בלבד. Windows משתמש בערוץ App Installer נפרד. הצלחת בדיקה אינה מעידה על פרסום גרסה חתומה.

## התקנה ראשונית

1. פרוס [שרת HTTPS](server/README.md) שבשליטתך מתוך main, עם תיקיית server כבסיס הפריסה. הגדר ACCESS_CODE ו־PC_CODE חזקים ונפרדים.
2. בחר [Basic או OTA](extension/README.md). שמור את נתיב התוסף הקיים, אפשר User Scripts רק ב־OTA/Full, הגדר סיסמת הגדרות, כתובת שרת, קוד מחשב וטוקן.
3. פתח YouTube Music במחשב. בטלפון פתח את כתובת השרת והתחבר עם הטוקן וקוד הגישה. אפשר להתקין את ה־PWA ולהשתמש באשף ההתקנה.
4. ב־Full, התקן את [Windows Companion](companion/README.md), אמת את תעודת המפרסם לפני מתן אמון, ובחר הרשאות מקומיות.
5. ניתן להוסיף [Neon](docs/neon/README.md) ו־[יומן](docs/calendar/README.md).

התקנה קיימת על main לא דורשת התקנה מחדש. אל תשנה טוקנים, קודים, כתובת שרת, תיקיית תוסף, מסד נתונים או תעודת מפרסם. [מדריך מעבר](docs/unified-setup/README.md).

## מבנה המערכת

<img width="840" src="docs/assets/architecture.svg" alt="תרשים חיבור הטלפון, השרת, התוסף, Windows ומסד הנתונים">

הטלפון שולח בקשות לשרת המאמת את החיבור. התוסף שולט בדפדפן, וה־Companion האופציונלי מטפל בפקודות Windows שהותרו במחשב. Neon אופציונלי לשמירת נתונים נתמכים.

## תיעוד

| מדריכים | קישור |
|---|---|
| בחירת התקנה | [Installation](docs/INSTALL.md) |
| שרת | [Relay](server/README.md) |
| תוסף | [Chrome](extension/README.md) |
| טלפון | [Phone](docs/phone/README.md) |
| Windows | [Companion](companion/README.md) |
| עדכונים | [Updates](docs/updates/README.md) |
| יומן | [Calendar](docs/calendar/README.md) |
| מסד נתונים | [Neon](docs/neon/README.md) |
| אבחון | [System Center](docs/system-center/README.md) |
| קבצים | [PC files](docs/pc-files-preview.md) |
| שאלות נפוצות | [FAQ](docs/FAQ.md) |
| פתרון בעיות | [Troubleshooting](docs/troubleshooting/README.md) |

## עדכונים ואבטחה

עדכוני שרת וטלפון מגיעים מהשרת הקיים. OTA מעדכן את מטען הקוד מתוך שרת מהימן. עדכוני מעטפת Chrome ו־Windows חתומים ומפורסמים בערוצים נפרדים. אין להסתמך על שרת שאינו בשליטתך: בדיקות hash אינן מגינות מפני שרת שנפרץ. צפייה בקבצים היא לקריאה בלבד ולבעלים מורשה; יש לכבד את פרטיות מי שהמסמכים שלו פתוחים במחשב.

[מדיניות אבטחה](SECURITY.md) · [מודל אמון](docs/security/README.md) · [סריקות קוד](https://github.com/almogmaman12/Ytm-r/security/code-scanning)

## פיתוח

כל שלוש ההתקנות נמצאות ב־main. בדיקות התאימות בודקות את שתי גרסאות התוסף, שרת וטלפון, דפדפן Chromium ובדיקות Windows. האתר מצלם את אותו ממשק אמיתי אוטומטית. חבילות בדיקה אינן גרסאות חתומות לפרסום.

[השתתפות בפיתוח](CONTRIBUTING.md) · [מפת דרכים](ROADMAP.md) · [תקלות והצעות](https://github.com/almogmaman12/Ytm-r/issues)

## רישיון

קוד ותיעוד הפרויקט תחת [MIT](LICENSE). לרכיבי צד שלישי רישיונות משלהם. הפרויקט אינו קשור רשמית ל־Google או ל־YouTube.
