

// BEGIN phone localization
// Phone locale is local only; never translate room identifiers or media metadata.
const phoneLocale=(()=>{try{return localStorage.getItem('phone_language')==='he'?'he':'en';}catch{return 'en';}})();
const phoneHebrew={"Connect to your PC":"התחברות למחשב","Paste the secret token from the extension's settings.":"יש להדביק את הטוקן הסודי מהגדרות התוסף.","Connect":"התחברות","Preview & personalize":"תצוגה מקדימה והתאמה אישית","Import phone preferences":"ייבוא הגדרות הטלפון","Restore encrypted migration package":"שחזור חבילת העברה מוצפנת","I have a pairing code":"יש לי קוד צימוד","On a phone that is already connected, open Settings, then Phones, then Pair another phone. Type the code it shows.":"בטלפון שכבר מחובר, יש לפתוח הגדרות, טלפונים, ואז צימוד טלפון נוסף. יש להזין את הקוד המוצג.","Pair this phone":"צימוד הטלפון הזה","Connecting…":"מתחבר…","App update available":"עדכון אפליקציה זמין","A new version of YTM Remote is ready.":"גרסה חדשה של YTM Remote מוכנה.","Later":"מאוחר יותר","Update now":"עדכון עכשיו","Your remote":"השלט שלך","Home":"בית","Customize":"התאמה אישית","Waiting for connection":"ממתין לחיבור","Remote shortcuts":"קיצורי שליטה","Swipe for more":"החליקו לעוד","Listening statistics ›":"סטטיסטיקות האזנה ‹","AT A GLANCE":"במבט מהיר","Live overview":"סקירה בזמן אמת","Now playing":"מתנגן עכשיו","Ready":"מוכן","Nothing playing":"לא מתנגן דבר","Like":"אהבתי","Liked":"סומן כאהוב","Ad playing":"פרסומת מתנגנת","Skip ad":"דילוג על פרסומת","Shuffle":"ערבוב","Repeat":"חזרה","Repeat 1":"חזרה על שיר אחד","Repeat all":"חזרה על הכול","VOLUME":"עוצמת שמע","Remote audio":"שמע מהמחשב","Wake YouTube Music on the PC":"הפעלת YouTube Music במחשב","Sound & playback":"שמע ונגינה","Boost":"הגברת שמע","Sleep":"טיימר שינה","End of song":"בסוף השיר","More playback actions":"פעולות נגינה נוספות","Radio":"רדיו","Similar":"דומים","Artist":"אמן","Playlist":"פלייליסט","Block":"חסימה","Tap PC / unlock sound":"שחרור שמע במחשב","Quick Mix":"מיקס מהיר","Build a queue from your music":"יצירת תור מהמוזיקה שלך","Next event":"האירוע הבא","Regular YouTube. Videos queue on this phone; the library, artist pages and albums need YouTube Music.":"ב-YouTube הרגיל הסרטונים נכנסים לתור בטלפון; הספרייה, האמנים והאלבומים דורשים YouTube Music.","Discover":"גילוי","Music worth finding.":"מוזיקה שכדאי לגלות.","Songs":"שירים","Albums":"אלבומים","Album":"אלבום","Artists":"אמנים","Playlists":"פלייליסטים","‹ Back to results":"חזרה לתוצאות ›","Start artist radio":"הפעלת רדיו אמן","Results":"תוצאות","Find something to play":"מצאו מה לנגן","Search your music, explore artists and discover albums.":"חפשו מוזיקה, גלו אמנים ואלבומים.","Tap a song to play":"לחיצה על שיר מנגנת אותו","Play next":"נגן הבא","More actions, including add to queue":"פעולות נוספות, כולל הוספה לתור","Browse":"עיון","Play":"נגן","Pause":"השהיה","Refresh":"רענון","Your collection":"האוסף שלך","Your library":"הספרייה שלך","Make a queue from your music":"יצירת תור מהמוזיקה שלך","Recently played":"נוגנו לאחרונה","Grid view":"תצוגת רשת","List view":"תצוגת רשימה","ON ROTATION":"בהאזנה חוזרת","Swipe to explore":"החליקו כדי לגלות עוד","Playback":"נגינה","Up next":"הבא בתור","Clear":"ניקוי","Select":"בחירה","Edit":"עריכה","CURRENT TRACK":"השיר הנוכחי","queued":"בתור","autoplay":"נגינה אוטומטית","Nothing queued":"התור ריק","Upcoming songs will appear here. Add music from Search or Library.":"השירים הבאים יופיעו כאן. אפשר להוסיף מוזיקה מהחיפוש או מהספרייה.","Next in queue":"הבאים בתור","Tap to play":"לחיצה לנגינה","Autoplay":"נגינה אוטומטית","YouTube Music adds these when the queue ends. Tap one to play it now.":"YouTube Music מוסיף אותם בסיום התור. לחיצה תנגן מיד.","Waiting to be queued":"ממתינים להוספה לתור","Save queue as a playlist":"שמירת התור כפלייליסט","Your computer":"המחשב שלך","Control room":"חדר הבקרה","Not connected":"לא מחובר","Windows PC":"מחשב Windows","Windows unavailable":"Windows לא זמין","Chrome unavailable":"Chrome לא זמין","Connect to your PC.":"יש להתחבר למחשב.","Browser":"דפדפן","Updates":"עדכונים","Settings":"הגדרות","Health":"תקינות","Extension settings":"הגדרות התוסף","Enable Remote settings in Chrome extension options once, then refresh.":"יש להפעיל הגדרות מרחוק באפשרויות התוסף ב-Chrome ואז לרענן.","Refresh settings":"רענון הגדרות","Check OTA":"בדיקת OTA","Reload extension":"טעינה מחדש של התוסף","Restore previous":"שחזור הקודם","Chrome browser tools":"כלי דפדפן Chrome","Open tabs":"כרטיסיות פתוחות","Recently closed":"נסגרו לאחרונה","Extensions":"תוספים","Open on PC":"פתיחה במחשב","Enable Advanced browser tools in Chrome for the new controls.":"יש להפעיל כלי דפדפן מתקדמים ב-Chrome כדי להשתמש בפקדים החדשים.","Playing":"נגן","Paused":"מושהה","Search":"חיפוש","Library":"ספרייה","PC":"מחשב","Step 1 of 3":"שלב 1 מתוך 3","Make it yours":"התאמה לטעמך","Appearance preview":"תצוגה מקדימה של העיצוב","Preview changes here. Nothing is saved until you apply.":"אפשר לראות שינויים כאן. דבר לא יישמר לפני האישור.","Choose your look":"בחירת עיצוב","Theme":"ערכת נושא","Dark":"כהה","AMOLED":"AMOLED","Midnight":"חצות","Forest":"יער","Plum":"שזיף","Warm dusk":"דמדומים חמים","Accent":"צבע הדגשה","Album art":"עטיפת אלבום","Purple":"סגול","Blue":"כחול","Green":"ירוק","Rose":"ורוד","Amber":"ענבר","Teal":"טורקיז","Choose your layout":"בחירת פריסה","Start screen":"מסך פתיחה","List density":"צפיפות רשימות","Comfortable":"מרווחת","Compact":"קומפקטית","Make it work for you":"התאמת השימוש","Haptic feedback":"משוב רטט","Swipe gestures":"מחוות החלקה","Refresh policy":"מדיניות רענון","Adaptive":"מסתגלת","Standard":"רגילה","Economy":"חסכונית","Cancel":"ביטול","Next":"הבא","Connection tools":"כלי חיבור","Relay migration":"העברת שרת ממסר","Move to a relay you own without deleting the existing connection. Export a password-encrypted migration package for the new relay, including your room token and access code. Enter any hosting credentials you want to carry over. Chrome and Windows must still be configured locally.":"מעבר לשרת ממסר שבבעלותך בלי למחוק את החיבור הקיים. אפשר לייצא חבילת העברה מוצפנת בסיסמה הכוללת טוקן וקוד גישה, ולהזין פרטי אירוח להעברה. עדיין יש להגדיר את Chrome ואת Windows מקומית.","New HTTPS relay address":"כתובת HTTPS של הממסר החדש","Deploy the new relay":"פריסת הממסר החדש","Configure its access codes, PC code and database. Back up data first; confirm the new server is under your control.":"יש להגדיר קודי גישה, קוד מחשב ומסד נתונים, לגבות תחילה ולוודא שהשרת החדש בשליטתך.","Export phone preferences":"ייצוא הגדרות הטלפון","Save a local copy. It contains appearance and dashboard settings only, not passwords, tokens or media history.":"שמירת עותק מקומי של העיצוב ולוח הבקרה בלבד, ללא סיסמאות, טוקנים או היסטוריית מדיה.","Export preferences only":"ייצוא הגדרות בלבד","Create encrypted credential package":"יצירת חבילת פרטי גישה מוצפנת","Configure Chrome and Windows locally":"הגדרה מקומית של Chrome ו-Windows","Keep the old relay URL and settings available for rollback. Use the same intended room on the new relay.":"יש לשמור את כתובת הממסר הקודם והגדרותיו לצורך שחזור ולהשתמש באותו חדר בממסר החדש.","Verify playback, calendar and PC controls":"אימות נגינה, יומן ושליטה במחשב","Open the new relay, authenticate manually, import preferences and re-pair guest phones as needed. Do not shut down the old relay until everything works.":"יש לפתוח את הממסר החדש, להזדהות ידנית, לייבא הגדרות ולצמד מחדש טלפוני אורחים לפי הצורך. אין לכבות את הממסר הקודם עד שהכול עובד.","Open trusted new relay":"פתיחת ממסר חדש מהימן","Only open a destination you control. The encrypted package is decrypted locally and the destination must match. To roll back, restore the previous relay on Chrome and Windows and reopen the original phone app.":"יש לפתוח רק יעד שבשליטתך. החבילה מפוענחת מקומית והיעד חייב להתאים. לשחזור, יש להחזיר את הממסר הקודם ב-Chrome וב-Windows ולפתוח את האפליקציה המקורית.","Owner access":"גישת מנהל","Connection credentials":"פרטי התחברות","Re-enter your phone access code to reveal the credentials stored on this owner phone. They hide after 60 seconds or when the app is backgrounded.":"יש להזין מחדש את קוד הגישה כדי להציג פרטי התחברות השמורים בטלפון המנהל. הם יוסתרו לאחר 60 שניות או במעבר לרקע.","Current access code":"קוד הגישה הנוכחי","Unlock":"פתיחת נעילה","Room token":"טוקן החדר","Copy room token":"העתקת טוקן החדר","Phone access code":"קוד גישה לטלפון","Copy access code":"העתקת קוד הגישה","PC_CODE, DATABASE_URL, VAPID_PRIVATE_JWK and local application passwords are not available from the phone. Retrieve them from your trusted hosting dashboard or local configuration.":"הערכים PC_CODE, DATABASE_URL, VAPID_PRIVATE_JWK וסיסמאות מקומיות אינם זמינים מהטלפון. יש לקבל אותם מלוח האירוח המהימן או מההגדרות המקומיות.","Encrypted transfer":"העברה מוצפנת","Migration package":"חבילת העברה","Confirm current phone access code":"אימות קוד הגישה הנוכחי לטלפון","PC_CODE (optional, from hosting settings)":"PC_CODE (אופציונלי, מהגדרות האירוח)","DATABASE_URL (optional)":"DATABASE_URL (אופציונלי)","VAPID_PRIVATE_JWK (optional)":"VAPID_PRIVATE_JWK (אופציונלי)","Other deployment secrets (optional)":"סודות פריסה נוספים (אופציונלי)","Encrypted migration file":"קובץ העברה מוצפן","Package password (12+ characters)":"סיסמת החבילה (12 תווים לפחות)","Repeat package password":"אימות סיסמת החבילה","Encrypt & download":"הצפנה והורדה","Back to migration checklist":"חזרה לרשימת שלבי ההעברה","Review decrypted settings locally. Copy deployment values only to your trusted hosting dashboard. Phone restore does not upload the hosting secrets.":"יש לבדוק את ההגדרות המפוענחות מקומית. יש להעתיק ערכי פריסה רק ללוח האירוח המהימן. שחזור הטלפון אינו מעלה את סודות האירוח.","Restore owner phone & connect":"שחזור טלפון המנהל והתחברות","0 selected":"0 נבחרו","To top":"לראש התור","To bottom":"לסוף התור","Remove":"הסרה","Waking up your relay":"מעיר את שרת הממסר","Free hosting puts the relay to sleep when nobody uses it. It usually takes under a minute to start again.":"שירות אירוח חינמי מרדים את הממסר כשאינו בשימוש. בדרך כלל ההתעוררות אורכת פחות מדקה.","Hide this":"הסתרה","Your music":"המוזיקה שלך","Choose songs or entire albums and playlists from music already loaded on your phone. No extra searches are performed.":"בחירת שירים, אלבומים ופלייליסטים שכבר נטענו בטלפון. לא מתבצע חיפוש נוסף.","Source":"מקור","All loaded music":"כל המוזיקה שנטענה","Songs only":"שירים בלבד","Albums & playlists":"אלבומים ופלייליסטים","Surprise me":"הפתיעו אותי","Clear selection":"ניקוי הבחירה","Add mix to queue":"הוספת המיקס לתור","Calendar":"יומן","Today":"היום","Week":"שבוע","Month":"חודש","Dots indicate saved events":"הנקודות מציינות אירועים שמורים","Sync Calendar on PC":"סנכרון היומן במחשב","Open Calendar on your PC and fetch fresh events.":"פתיחת היומן במחשב וקבלת אירועים מעודכנים.","Saved events":"אירועים שמורים","Days with events":"ימים עם אירועים","All-day events":"אירועים לכל היום","View event day":"הצגת יום האירוע","Day at a glance":"היום במבט מהיר","Timeline":"ציר זמן","Cards":"כרטיסים","Whole week":"כל השבוע","Whole month":"כל החודש","All events":"כל האירועים","Remaining":"נותרו","Event reminders":"תזכורות לאירועים","Get a push notification 10 minutes before readable timed events.":"קבלת התראה 10 דקות לפני אירוע מתוזמן שניתן לקרוא.","Enable notifications":"הפעלת התראות","Send test notification":"שליחת התראת ניסיון","Turn off notifications":"כיבוי התראות","Read-only · Events cached on your relay server":"קריאה בלבד · האירועים נשמרים במטמון בשרת הממסר","UP NEXT":"הבא בתור","Queue is empty":"התור ריק","Open full player":"פתיחת הנגן המלא","Listening statistics":"סטטיסטיקות האזנה","Done":"סיום","Loading…":"טוען…","Year":"שנה","All time":"כל התקופה","Custom":"מותאם אישית","From (UTC)":"מתאריך (UTC)","To (UTC)":"עד תאריך (UTC)","Apply dates":"החלת תאריכים","Daily listening":"האזנה יומית","Top songs":"השירים המובילים","Top artists":"האמנים המובילים","Recent listening":"האזנות אחרונות","Tracking & privacy":"מעקב ופרטיות","Saved privately in Neon. Tracking starts only when enabled and works even when your phone is closed. Dates are UTC. Ads and unobserved playback are excluded.":"הנתונים נשמרים באופן פרטי ב-Neon. המעקב מתחיל רק לאחר הפעלה ופועל גם כשהטלפון סגור. התאריכים לפי UTC. פרסומות ונגינה שלא נצפתה אינן נכללות.","Enable listening history":"הפעלת היסטוריית האזנה","Include regular YouTube":"כלול YouTube רגיל","Allow paired phones to view":"מתן הרשאת צפייה לטלפונים מצומדים","Retention":"תקופת שמירה","Forever":"ללא הגבלה","30 days":"30 ימים","90 days":"90 ימים","365 days":"365 ימים","Save settings":"שמירת הגדרות","Export CSV":"ייצוא CSV","Export JSON":"ייצוא JSON","Clear all history":"מחיקת כל ההיסטוריה","Personalize":"התאמה אישית","Dashboard & navigation":"לוח בקרה וניווט","Preferences are saved on this phone. Changes are applied immediately.":"ההגדרות נשמרות בטלפון והשינויים מוחלים מיד.","Open app on":"מסך פתיחה","Dashboard":"לוח בקרה","Dashboard spacing":"מרווחים בלוח הבקרה","Dashboard cards":"כרטיסי לוח הבקרה","Show, hide, reorder or resize individual cards.":"הצגה, הסתרה, שינוי סדר וגודל של כרטיסים.","Quick actions":"פעולות מהירות","Bottom navigation":"ניווט תחתון","Home and Playing always remain available. PC appears only for the owner.":"בית ונגן תמיד זמינים. מסך המחשב מופיע רק למנהל.","Cloud layout":"פריסה בענן","Save your layout to Neon, or load a saved layout on another owner phone. Only dashboard preferences are stored. Your local layout works offline.":"אפשר לשמור את הפריסה ב-Neon או לטעון אותה בטלפון מנהל אחר. רק העדפות לוח הבקרה נשמרות. הפריסה המקומית עובדת גם ללא חיבור.","Save to cloud":"שמירה בענן","Load cloud layout":"טעינת פריסה מהענן","Reset layout":"איפוס פריסה","Owner device":"מכשיר מנהל","Paired device":"מכשיר מצומד","This phone":"הטלפון הזה","Remote connection":"חיבור מרחוק","Quick access":"גישה מהירה","Playback studio":"אולפן נגינה","System Center":"מרכז המערכת","No matching settings. Try another search.":"לא נמצאו הגדרות מתאימות. נסו חיפוש אחר.","YTM Remote · Settings are saved on this phone unless otherwise noted.":"YTM Remote · ההגדרות נשמרות בטלפון הזה אלא אם צוין אחרת.","Appearance & feel":"מראה ותחושה","Live appearance preview":"תצוגה מקדימה חיה","Interactive setup & preview":"הגדרה אינטראקטיבית ותצוגה מקדימה","When supported by this phone.":"כאשר הטלפון תומך בכך.","Player swipe gestures":"מחוות החלקה בנגן","Swipe left or right on artwork or mini player to skip; swipe up on the mini player to expand.":"החליקו ימינה או שמאלה על העטיפה או המיני-נגן למעבר בין שירים, והחליקו למעלה להרחבה.","Do-not-play list":"רשימת חסימת נגינה","On this phone":"בטלפון הזה","Device name":"שם המכשיר","Shown next to songs you add and in device activity.":"מופיע ליד השירים שנוספו ובפעילות המכשיר.","Lock-screen and notification controls":"שליטה ממסך הנעילה ומההתראות","Plays a silent sound so Android shows play, pause, skip and the song's cover. It can pause other audio on this phone.":"מנגן צליל שקט כדי ש-Android יציג פקדי נגינה ואת עטיפת השיר. עשוי להשהות שמע אחר בטלפון.","Keep the screen on while the app is open":"השארת המסך דולק כשהאפליקציה פתוחה","Volume limit:":"מגבלת עוצמה:","No limit":"ללא הגבלה","The volume slider on this phone will not go above this. The PC's own volume is not capped.":"מחוון העוצמה בטלפון לא יעלה מעבר למגבלה זו. עוצמת המחשב עצמו אינה מוגבלת.","Fix and check":"תיקון ובדיקה","Automatic status checks":"בדיקות מצב אוטומטיות","Adaptive (recommended)":"מסתגלת (מומלץ)","Self-healing system":"מערכת תיקון עצמי","Check now":"בדיקה עכשיו","Automatic phone connection repair":"תיקון אוטומטי של חיבור הטלפון","Checks the relay connection while this app is visible. Never restarts Windows or closes Chrome.":"בודק את החיבור לממסר כשהאפליקציה מוצגת. אינו מפעיל מחדש את Windows ואינו סוגר את Chrome.","Recover missing music tab":"שחזור כרטיסיית מוזיקה חסרה","Opt in to reopen YouTube Music after a sustained outage when Chrome is reachable and the helper permits wake. This can reopen a deliberately closed tab.":"הפעלת פתיחה מחדש של YouTube Music לאחר ניתוק ממושך, אם Chrome זמין והתוסף מאפשר זאת. פעולה זו עשויה לפתוח כרטיסייה שנסגרה בכוונה.","Clear recovery history":"מחיקת היסטוריית שחזור","Relay migration & credentials":"העברת ממסר ופרטי גישה","Owner-only credential manager, encrypted migration package, and guided cutover. Your current connection is not changed.":"ניהול פרטי גישה למנהל בלבד, חבילה מוצפנת והעברה מודרכת. החיבור הנוכחי אינו משתנה.","Migration assistant":"אשף העברה","View my connection credentials":"הצגת פרטי ההתחברות שלי","Chrome profile":"פרופיל Chrome","Launch Chrome using":"הפעלת Chrome באמצעות","Chrome default (automatic)":"ברירת המחדל של Chrome (אוטומטי)","Connect to the Windows companion to load profiles.":"יש להתחבר ליישום Windows הנלווה כדי לטעון פרופילים.","Applies to Chrome, YouTube, YouTube Music and Calendar launches. Tab controls and cached events still belong to the connected Chrome helper. Closing Chrome closes all visible Chrome windows.":"חל על פתיחת Chrome, YouTube, YouTube Music והיומן. פקדי הכרטיסיות והאירועים שבמטמון עדיין שייכים לתוסף Chrome המחובר. סגירת Chrome סוגרת את כל חלונותיו הגלויים.","Connection health":"תקינות החיבור","Check your relay, database and calendar storage without interrupting music.":"בדיקת הממסר, מסד הנתונים ואחסון היומן ללא הפרעה למוזיקה.","Reload this page":"טעינה מחדש של הדף","Reload YouTube Music on the PC":"טעינה מחדש של YouTube Music במחשב","Use these if something looks stuck. Reloading YouTube Music on the PC stops the music for a few seconds. The round arrow on the Playing screen refreshes everything without interrupting playback.":"שימוש במקרה של תקלה. טעינה מחדש של YouTube Music במחשב תפסיק את המוזיקה לכמה שניות. חץ הרענון במסך הנגן מרענן בלי להפריע לנגינה.","Check":"בדיקה","Deep check":"בדיקה מעמיקה","Tests each part of the YouTube Music connection. The deep check briefly adds a copy of the current song to the end of the queue and removes it again.":"בודק את כל חלקי החיבור ל-YouTube Music. בדיקה מעמיקה מוסיפה זמנית עותק של השיר הנוכחי לסוף התור ומסירה אותו.","Phones":"טלפונים","Pair another phone":"צימוד טלפון נוסף","View device activity":"הצגת פעילות מכשירים","Paired phones use their own key. Pause a device to temporarily stop its access, or grant it read-only calendar access. Calendar sharing is off by default. Remove permanently revokes its key.":"לטלפונים מצומדים מפתח משלהם. אפשר להשהות גישה זמנית או להעניק גישה ליומן לקריאה בלבד. שיתוף היומן כבוי כברירת מחדל. הסרה מבטלת את המפתח לצמיתות.","This phone was paired with a code.":"הטלפון הזה צומד באמצעות קוד.","Music permissions: not reported":"הרשאות מוזיקה: לא התקבל מידע","Sign out of this phone":"יציאה מהטלפון הזה","Security":"אבטחה","Change access code":"שינוי קוד גישה","Change token":"שינוי טוקן","Changing the token disconnects this phone until you enter a new one.":"שינוי הטוקן מנתק את הטלפון עד להזנת טוקן חדש.","Check, troubleshoot and manage your remote.":"בדיקה, פתרון תקלות וניהול השלט שלך.","Windows status":"מצב Windows","Companion, memory, power and uptime":"יישום נלווה, זיכרון, חשמל וזמן פעילות","Health & activity":"תקינות ופעילות","Notifications":"התראות","System alerts and push settings":"התראות מערכת והגדרות התראות דחיפה","Connection history":"היסטוריית חיבורים","Relay sessions and recent connections":"הפעלות ממסר וחיבורים אחרונים","Connection analytics":"ניתוח חיבורים","Latency charts and observed uptime":"גרפי השהיה וזמינות שנמדדה","Database & troubleshooting":"מסד נתונים ופתרון תקלות","Database usage":"שימוש במסד הנתונים","Storage and SQL request totals":"אחסון וסיכום בקשות SQL","Neon optimization":"מיטוב Neon","Requests by feature and suggestions":"בקשות לפי תכונה והצעות","Live relay logs":"יומני ממסר בזמן אמת","Search and filter sanitized events":"חיפוש וסינון אירועים ללא מידע רגיש","Security & support":"אבטחה ותמיכה","Security monitor":"ניטור אבטחה","Rejected codes and rate-limit blocks":"קודים שנדחו וחסימות עקב מגבלת קצב","Diagnostic report":"דוח אבחון","Copy or download troubleshooting data":"העתקה או הורדה של נתוני אבחון","Application":"אפליקציה","App updates":"עדכוני אפליקציה","Check for a new phone app build":"בדיקת גרסה חדשה לאפליקציית הטלפון","System diagnostics are available on the owner phone with an access code.":"אבחון המערכת זמין בטלפון המנהל עם קוד גישה.","Updates are checked while connected.":"עדכונים נבדקים בזמן החיבור.","Calendar appearance":"עיצוב היומן","Customize the calendar on this phone. These options do not change Google Calendar.":"התאמת היומן בטלפון. האפשרויות אינן משנות את Google Calendar.","Default calendar view":"תצוגת יומן כברירת מחדל","Agenda style":"סגנון סדר יום","Event cards":"כרטיסי אירועים","Compact agenda":"סדר יום קומפקטי","Calendar palette":"ערכת צבעים ליומן","Match app accent":"התאמה לצבע ההדגשה של האפליקציה","Ocean":"אוקיינוס","Sunset":"שקיעה","Botanical":"צמחייה","Timed events":"אירועים מתוזמנים","Current event":"האירוע הנוכחי","Use custom event colors":"שימוש בצבעי אירועים מותאמים","Overrides the palette colors.":"מחליף את צבעי הערכה.","Upcoming events on Now Playing":"אירועים קרובים במסך הנגן","Only shows saved events you are allowed to view.":"מציג רק אירועים שמורים שיש לך הרשאה לראות.","Hide event names on the player":"הסתרת שמות אירועים בנגן","Show only the time and calendar status.":"הצגת שעה ומצב היומן בלבד.","Cache manager":"ניהול מטמון","Clear only selected data on this phone. Your token, paired key, passwords, settings, calendar backup and database stay unchanged.":"מחיקת נתונים שנבחרו בלבד בטלפון. הטוקן, מפתח הצימוד, הסיסמאות, ההגדרות, גיבוי היומן ומסד הנתונים נשארים ללא שינוי.","Recalculate":"חישוב מחדש","Close":"סגירה","Save as a playlist":"שמירה כפלייליסט","Playlist name":"שם הפלייליסט","Save":"שמירה","Playback options":"אפשרויות נגינה","Playback preferences":"העדפות נגינה","Never play…":"לעולם לא לנגן…","This song":"השיר הזה","This artist":"האמן הזה","Secure connection":"חיבור מאובטח","Access code":"קוד גישה","This relay asks for an access code before it lets a phone in.":"הממסר דורש קוד גישה לפני חיבור הטלפון.","Confirm action":"אישור פעולה","Continue":"המשך","Speed":"מהירות","Apply":"החלה","After this song":"אחרי השיר הזה","Turn off timer":"כיבוי הטיימר","Track actions":"פעולות לשיר","DEVICE ACCESS":"גישה למכשיר","Access paused":"הגישה הושהתה","The owner has temporarily paused this device. Your pairing is still saved. The app will reconnect automatically when access is restored.":"המנהל השהה זמנית את המכשיר. הצימוד נשמר. האפליקציה תתחבר מחדש אוטומטית כאשר הגישה תוחזר.","Check again":"בדיקה חוזרת","Paired devices":"מכשירים מצומדים","Activity history":"היסטוריית פעילות","All activity":"כל הפעילות","Access changes":"שינויי גישה","Music requests":"בקשות מוזיקה","Refresh history":"רענון ההיסטוריה","Secret token":"טוקן סודי","Pairing code":"קוד צימוד","Open or switch YouTube and YouTube Music on the PC":"פתיחה או מעבר בין YouTube ו-YouTube Music במחשב","Open or switch site":"פתיחה או החלפת אתר","Force refresh":"רענון כפוי","Seek":"מיקום בנגינה","Previous":"הקודם","Back 10 seconds":"אחורה 10 שניות","Forward 10 seconds":"קדימה 10 שניות","Volume":"עוצמת שמע","Never play this artist":"לא לנגן את האמן הזה","Tap PC to unlock sound":"שחרור שמע במחשב","Search YouTube Music":"חיפוש ב-YouTube Music","Clear music search":"ניקוי חיפוש מוזיקה","What to search for":"סוג החיפוש","Go back":"חזרה","Return to music search":"חזרה לחיפוש מוזיקה","Play collection next":"נגן את האוסף הבא","Add collection to queue":"הוספת האוסף לתור","Add to queue":"הוספה לתור","Pin collection on this phone":"הצמדת האוסף בטלפון","Pin collection":"הצמדת אוסף","Unpin collection":"ביטול הצמדת אוסף","Filter page content":"סינון תוכן הדף","Refresh library":"רענון הספרייה","Library section":"מדור בספרייה","Recently played tracks":"שירים שנוגנו לאחרונה","Open now playing":"פתיחת מסך הנגן","Play or pause":"נגינה או השהיה","PC controls":"שליטה במחשב","PC control sections":"מדורי שליטה במחשב","Open web address on PC":"פתיחת כתובת אינטרנט במחשב","Sections":"מדורים","Cancel preview":"ביטול התצוגה המקדימה","Close migration":"סגירת ההעברה","Close credentials":"סגירת פרטי הגישה","Close package":"סגירת החבילה","Private notes, never uploaded":"הערות פרטיות, אינן מועלות","Selected songs":"שירים נבחרים","Close mix":"סגירת המיקס","Close calendar":"סגירת היומן","Refresh calendar":"רענון היומן","Calendar view":"תצוגת יומן","Previous week":"השבוע הקודם","Next week":"השבוע הבא","Calendar dates":"תאריכי יומן","Selected view summary":"סיכום התצוגה הנבחרת","Highlighted event":"אירוע מודגש","Event progress":"התקדמות האירוע","Saved timed events across the selected day":"אירועים מתוזמנים שמורים לאורך היום שנבחר","Agenda layout":"פריסת סדר יום","Previous day":"היום הקודם","Next day":"היום הבא","Today event filter":"סינון אירועי היום","Expanded mini player":"מיני-נגן מורחב","Collapse mini player":"כיווץ המיני-נגן","Like song":"סימון שיר כאהוב","Playback position":"מיקום בנגינה","Date range":"טווח תאריכים","Back to settings":"חזרה להגדרות","Close settings":"סגירת ההגדרות","Find a setting":"חיפוש הגדרה","Search settings":"חיפוש בהגדרות","Clear search":"ניקוי החיפוש","My phone":"הטלפון שלי","Close playback studio":"סגירת אולפן הנגינה","Playback control":"שליטה בנגינה","Decrease":"הפחתה","Playback speed":"מהירות נגינה","Increase":"הגברה","Presets":"הגדרות מוכנות","Close track actions":"סגירת פעולות לשיר","Close activity":"סגירת פעילות","Theme, colors, density and gestures":"ערכת נושא, צבעים, צפיפות ומחוות","Manage blocked songs and artists":"ניהול שירים ואמנים חסומים","Device name, lock screen, display and volume limit":"שם מכשיר, מסך נעילה, תצוגה ומגבלת עוצמה","Connection & diagnostics":"חיבור ואבחון","Chrome profile, relay and PC health, repair tools":"פרופיל Chrome, תקינות ממסר ומחשב, כלי תיקון","Paired phones":"טלפונים מצומדים","Pair, pause, resume and view activity":"צימוד, השהיה, חידוש והצגת פעילות","Change access code or connection token":"שינוי קוד גישה או טוקן חיבור","Notifications, analytics, Neon, logs, security and updates":"התראות, ניתוח נתונים, Neon, יומנים, אבטחה ועדכונים","Timeline, event colors and Now Playing preview":"ציר זמן, צבעי אירועים ותצוגה בנגן","View and clear data saved on this phone":"הצגת נתונים שמורים בטלפון ומחיקתם","Music":"מוזיקה","Devices & access":"מכשירים וגישה","Support & system":"תמיכה ומערכת","PC connected":"המחשב מחובר","PC offline":"המחשב לא מחובר","Ready for playback":"מוכן לנגינה","Relay connected · PC unavailable":"הממסר מחובר · המחשב לא זמין","Remote connection · tap to check":"חיבור מרחוק · לחיצה לבדיקה","Waiting for PC…":"ממתין למחשב…","Access code needed":"נדרש קוד גישה","Reconnecting…":"מתחבר מחדש…","No internet connection":"אין חיבור לאינטרנט","Still waking up…":"עדיין מתעורר…","Waiting for your phone to get back online.":"ממתין לחזרת הטלפון לרשת.","Device paused":"המכשיר מושהה","Waiting for your PC. Check that YouTube Music is open in Chrome and the token matches.":"ממתין למחשב. יש לוודא ש-YouTube Music פתוח ב-Chrome ושהטוקן תואם.","Unavailable":"לא זמין","Nothing to show here.":"אין מה להציג כאן.","Not connected to your PC yet.":"המחשב עדיין לא מחובר.","No response. Check that YouTube Music is open on the PC.":"אין תגובה. יש לוודא ש-YouTube Music פתוח במחשב.","Searching…":"מחפש…","Showing saved library · refreshing…":"מציג ספרייה שמורה · מרענן…","Showing saved library · PC offline":"מציג ספרייה שמורה · המחשב לא מחובר","Showing saved library · refresh failed":"מציג ספרייה שמורה · הרענון נכשל","Nothing here yet.":"עדיין אין כאן דבר.","Artist radio":"רדיו אמן","Play first song":"נגן את השיר הראשון","Play collection":"נגן את האוסף","Showing saved results · refreshing…":"מציג תוצאות שמורות · מרענן…","Loading from your PC…":"טוען מהמחשב…","Saved results from this session":"תוצאות שמורות מההפעלה הזו","Showing available results from your PC":"מציג תוצאות זמינות מהמחשב","No items returned":"לא התקבלו פריטים","No items were returned for this page.":"לא התקבלו פריטים עבור דף זה.","Opening Calendar and waiting for fresh events…":"פותח את היומן וממתין לאירועים חדשים…","Opening Calendar in the selected Chrome profile…":"פותח את היומן בפרופיל Chrome שנבחר…","Launching Chrome on the PC…":"מפעיל את Chrome במחשב…","Calendar launch confirmed. Waiting for the connected helper to report fresh events…":"פתיחת היומן אושרה. ממתין לדיווח אירועים חדשים מהתוסף…","Waiting for the Chrome helper…":"ממתין לתוסף Chrome…","Monthly overview":"סקירה חודשית","Happening now":"מתרחש עכשיו","Next saved event":"האירוע השמור הבא","This month":"החודש","This week":"השבוע","Month agenda":"סדר יום חודשי","Week agenda":"סדר יום שבועי","Agenda not synced":"סדר היום לא סונכרן","No remaining saved events":"אין אירועים שמורים נוספים","No events saved for today":"אין אירועים שמורים להיום","No saved events":"אין אירועים שמורים","Your agenda is waiting":"סדר היום ממתין לסנכרון","Switch to All events to see earlier events.":"עברו לכל האירועים כדי לראות אירועים קודמים.","Open Calendar on your PC to sync more dates.":"פתחו את היומן במחשב כדי לסנכרן תאריכים נוספים.","Open any Google Calendar tab on your PC to sync events.":"פתחו כרטיסיית Google Calendar במחשב כדי לסנכרן אירועים.","In progress":"מתרחש כעת","All day":"כל היום","Refreshing…":"מרענן…","Offline. Showing saved events.":"אין חיבור. מציג אירועים שמורים.","Loading Chrome profiles…":"טוען פרופילי Chrome…","Relay unavailable.":"הממסר לא זמין.","Companion did not respond. Try Refresh.":"היישום הנלווה לא הגיב. נסו לרענן.","Selected profile saved.":"הפרופיל שנבחר נשמר.","Chrome default restored.":"ברירת המחדל של Chrome שוחזרה.","Calendar access":"גישה ליומן","Read-only events and schedule":"אירועים ולוח זמנים לקריאה בלבד","Resume access":"חידוש גישה","Pause access":"השהיית גישה","No paired phones yet.":"אין עדיין טלפונים מצומדים.","Allow again":"אפשר שוב","Clear search history":"מחיקת היסטוריית חיפוש","Checking…":"בודק…","Not connected to your PC.":"המחשב לא מחובר.","Running the deep check…":"מבצע בדיקה מעמיקה…","Saving…":"שומר…","Could not save the playlist.":"שמירת הפלייליסט נכשלה.","Playback rate":"קצב נגינה","Amplification above normal volume":"הגברה מעל העוצמה הרגילה","Stop playback after":"הפסקת הנגינה אחרי","Start timer":"הפעלת טיימר","PC offline · controls are unavailable.":"המחשב לא מחובר · הפקדים אינם זמינים.","Request sent. Waiting for the PC to report the new value.":"הבקשה נשלחה. ממתין לדיווח הערך החדש מהמחשב.","No confirmation from the PC. Check its connection before trying again.":"לא התקבל אישור מהמחשב. יש לבדוק את החיבור לפני ניסיון נוסף.","Checking live relay and database…":"בודק את הממסר ומסד הנתונים…","Loading activity…":"טוען פעילות…","No response. Refresh to try again.":"אין תגובה. רעננו לניסיון נוסף.","No matching activity yet.":"לא נמצאה פעילות מתאימה.","Connect to the relay before checking.":"יש להתחבר לממסר לפני הבדיקה.","You are using the latest phone app.":"אפליקציית הטלפון מעודכנת.","Could not check for updates. Try again.":"בדיקת העדכונים נכשלה. נסו שוב.","Could not download the new build. Try again.":"הורדת הגרסה החדשה נכשלה. נסו שוב.","Disconnected. Refresh after reconnecting.":"החיבור נותק. רעננו לאחר התחברות מחדש.","Settings / System Center":"הגדרות / מרכז המערכת","Back to System Center":"חזרה למרכז המערכת","No response. Try again.":"אין תגובה. נסו שוב.","Loading release notes…":"טוען הערות גרסה…","Listening time":"זמן האזנה","Total listening":"סך ההאזנה","Total time":"זמן כולל","Plays":"נגינות","Unique tracks":"שירים ייחודיים","Unique artists":"אמנים ייחודיים","Tracks":"שירים","Active days":"ימי פעילות","No listening data in this period.":"אין נתוני האזנה בתקופה הזו.","No listening data yet.":"אין עדיין נתוני האזנה.","Unknown artist":"אמן לא ידוע","Choose a valid date range.":"יש לבחור טווח תאריכים תקין.","Export ready.":"הייצוא מוכן.","History cleared.":"ההיסטוריה נמחקה.","Settings saved.":"ההגדרות נשמרו.","Export too large. Select a shorter date range.":"הייצוא גדול מדי. יש לבחור טווח תאריכים קצר יותר.","Tracking enabled · UTC dates · recent 31 active days shown":"המעקב פעיל · תאריכים לפי UTC · מוצגים 31 ימי הפעילות האחרונים","Tracking disabled. Enable it under Tracking & privacy to start recording.":"המעקב כבוי. יש להפעיל אותו במעקב ופרטיות כדי להתחיל לתעד.","Permanently delete all listening history for this room?":"למחוק לצמיתות את כל היסטוריית ההאזנה בחדר הזה?","Launch Chrome":"הפעלת Chrome","Launch Chrome minimized":"הפעלת Chrome ממוזער","Close Chrome":"סגירת Chrome","Windows controls":"פקדי Windows","Connected":"מחובר","Offline":"לא מחובר","Online":"מחובר","Muted":"מושתק","Mute":"השתקה","Unmute":"ביטול השתקה","Playback status":"מצב נגינה","Audio":"שמע","Connection":"חיבור","Phone":"טלפון","Language":"שפה","Interface language":"שפת הממשק","Saved on this phone. Changing language reloads the interface without changing playback.":"נשמר בטלפון הזה. שינוי השפה טוען מחדש את הממשק בלי לשנות את הנגינה.","Qualified plays":"נגינות שנכללו","Unique songs":"שירים ייחודיים","Daily average":"ממוצע יומי","Short listens":"האזנות קצרות","Nothing recorded yet.":"עדיין לא תועדו האזנות.","Unknown song":"שיר לא ידוע","Play / pause":"נגינה / השהיה","Next track":"השיר הבא","Previous track":"השיר הקודם","Open music / YouTube":"פתיחת מוזיקה / YouTube","Open calendar":"פתיחת היומן","Sync calendar":"סנכרון היומן","Relay connected · Music connected":"הממסר מחובר · המוזיקה מחוברת","Relay connected · Music offline":"הממסר מחובר · המוזיקה לא מחוברת","Relay not connected":"הממסר לא מחובר","Live status when connected. Windows data may be unavailable.":"מצב בזמן אמת בעת החיבור. ייתכן שנתוני Windows אינם זמינים.","No track":"אין שיר","Open Now playing":"פתיחת הנגן","Waiting for fresh status":"ממתין למצב מעודכן","Unknown / offline":"לא ידוע / לא מחובר","Open PC controls":"פתיחת השליטה במחשב","Open":"פתוח","Closed":"סגור","Unknown":"לא ידוע","Helper connected":"התוסף מחובר","Background processes running":"תהליכי רקע פועלים","Windows snapshot":"תמונת מצב Windows","Window state not confirmed":"מצב החלון לא אומת","Calendar event":"אירוע ביומן","No upcoming event":"אין אירוע קרוב","Calendar snapshot":"תמונת מצב היומן","Saved":"נשמר","Relay connected":"הממסר מחובר","Relay offline":"הממסר לא מחובר","Playback connected":"הנגינה מחוברת","Playback offline":"הנגינה לא מחוברת","Helper offline":"התוסף לא מחובר","Reconnect for live status":"יש להתחבר מחדש למצב בזמן אמת","Half":"חצי","Full":"מלא","Browser only":"דפדפן בלבד","Connecting":"מתחבר","Windows connected":"Windows מחובר","Windows connecting":"Windows מתחבר","Windows offline":"Windows לא מחובר","Chrome connected":"Chrome מחובר","Chrome offline":"Chrome לא מחובר","Chrome tools remain available.":"כלי Chrome עדיין זמינים.","Waiting for Windows status…":"ממתין למצב Windows…","Waiting for PC connection…":"ממתין לחיבור המחשב…","Read only":"קריאה בלבד","Limited":"מוגבל","Browser tools":"כלי דפדפן","Update center":"מרכז עדכונים","Diagnostics":"אבחון","Audio output":"פלט שמע","Windows master volume":"עוצמת שמע ראשית של Windows","Select output":"בחירת פלט","Audio device":"התקן שמע","Windows media":"מדיה ב-Windows","Media keys":"מקשי מדיה","NOW PLAYING":"מתנגן עכשיו","No active media session":"אין מדיה פעילה","Stop":"עצירה","System at a glance":"המערכת במבט מהיר","Uptime":"זמן פעילות","Companion":"יישום נלווה","RAM used":"זיכרון RAM בשימוש","Battery":"סוללה","Helper online":"התוסף מחובר","Browser windows":"חלונות דפדפן","Background":"ברקע","Running shell":"מעטפת פעילה","Not reported":"לא דווח","Launch selected profile":"הפעלת הפרופיל שנבחר","Close all Chrome windows":"סגירת כל חלונות Chrome","Four components":"ארבעה רכיבים","Check all":"בדיקת הכול","Compatibility":"תאימות","Compatible":"תואם","Update required":"נדרש עדכון","Shell API":"ממשק המעטפת","Required API":"ממשק נדרש","Phone ↔ relay":"טלפון ↔ ממסר","Same build":"אותה גרסה","Phone update available":"עדכון טלפון זמין","Installed vs running shell":"מעטפת מותקנת לעומת פעילה","Match":"תואם","Reload / different profile":"טעינה מחדש / פרופיל אחר","Windows companion":"יישום Windows","Signed MSIX":"MSIX חתום","Installed":"מותקן","Latest":"העדכני ביותר","Not checked":"לא נבדק","Check update":"בדיקת עדכון","Review & install":"סקירה והתקנה","Extension shell":"מעטפת התוסף","Signed archive":"ארכיון חתום","Check / review":"בדיקה / סקירה","Review":"סקירה","Approve rollback":"אישור שחזור גרסה","Approve update":"אישור עדכון","OTA payload":"מטען OTA","Automatic":"אוטומטי","Cached":"במטמון","Relay":"שרת ממסר","Status":"מצב","Running music payload":"מטען מוזיקה פעיל","No live music tab":"אין כרטיסיית מוזיקה פעילה","Phone app":"יישום הטלפון","Web build":"גרסת אינטרנט","Check phone update":"בדיקת עדכון לטלפון","Install phone update":"התקנת עדכון לטלפון","Rollback & recovery":"שחזור והתאוששות","Review signed rollback":"סקירת שחזור חתום","Automatic updates":"עדכונים אוטומטיים","On":"פעיל","Off":"כבוי","Paused or off":"מושהה או כבוי","Service health":"תקינות שירותים","On demand":"לפי דרישה","Render relay":"ממסר Render","Chrome helper":"תוסף Chrome","Music tab":"לשונית מוזיקה","Neon database":"מסד נתונים Neon","GitHub releases":"גרסאות GitHub","External checks":"בדיקות חיצוניות","Check services":"בדיקת שירותים","Last snapshot":"תמונת המצב האחרונה","None":"אין","Restart connection":"אתחול החיבור","Extension integrity":"שלמות התוסף","Checked":"נבדק","Version checked":"גרסה שנבדקה","Verify signed files":"אימות קבצים חתומים","Recovery & backup":"התאוששות וגיבוי","Settings mirror":"עותק הגדרות","Present":"קיים","Missing":"חסר","Pre-update backup":"גיבוי לפני עדכון","Not yet created":"טרם נוצר","Schema":"סכמה","Last cloud backup":"גיבוי ענן אחרון","Cloud status":"מצב הענן","Unattended readiness":"מוכנות לפעולה ללא השגחה","Preflight":"בדיקה מקדימה","Windows sign-in startup":"הפעלה בעת כניסה ל-Windows","App Installer update channel":"ערוץ עדכוני App Installer","Associated":"משויך","Not associated":"לא משויך","Remote Windows controls":"שליטה מרחוק ב-Windows","Remote companion updates":"עדכוני יישום נלווה מרחוק","Remote extension updates":"עדכוני תוסף מרחוק","Automatic crash recovery":"התאוששות אוטומטית מקריסה","Enabled":"מופעל","Armed":"מוכן לפעולה","Crash recovery":"התאוששות מקריסה","Yes":"כן","No":"לא","Watcher":"מנטר","UI heartbeat age":"זמן מאז אות החיים של הממשק","Task repairs":"תיקוני משימות","Last Windows resume":"התעוררות Windows האחרונה","Relay state":"מצב הממסר","Remote diagnostic report":"דוח אבחון מרחוק","Copy diagnostic report":"העתקת דוח אבחון","Diagnostic report copied.":"דוח האבחון הועתק.","Recent activity":"פעילות אחרונה","Refresh to connect.":"רעננו כדי להתחבר.","More actions":"פעולות נוספות","Dismiss":"סגירה","Explicit":"תוכן בוטה","Remove device?":"להסיר את המכשיר?","Remove from queue":"הסרה מהתור","Open artist":"פתיחת אמן","Open album":"פתיחת אלבום","Start radio":"הפעלת רדיו","Play now":"נגן עכשיו","Search history":"היסטוריית חיפוש","Recent searches":"חיפושים אחרונים","No recent searches":"אין חיפושים אחרונים","Loading statistics…":"טוען סטטיסטיקות…","Loading listening statistics…":"טוען סטטיסטיקות האזנה…","Listening insights":"תובנות האזנה","Your time, top tracks & artists":"זמן ההאזנה, השירים והאמנים המובילים","Swipe down to close":"החליקו מטה לסגירה","YOUR MUSIC / INSIGHTS":"המוזיקה שלך / תובנות","THE SOUND OF YOUR DAYS":"הצליל של הימים שלך","Listening":"האזנה","insights":"תובנות","Set up listening history":"הגדרת היסטוריית האזנה","YOUR RHYTHM":"הקצב שלך","ON REPEAT":"בהשמעה חוזרת","YOUR FAVORITES":"המועדפים שלך","TIMELINE":"ציר זמן","Control your listening data":"ניהול נתוני ההאזנה שלך","Swipe left or right on artwork or mini player to skip; swipe up to expand and down on the expanded artwork or header to close.":"החליקו ימינה או שמאלה על העטיפה או המיני-נגן למעבר בין שירים; למעלה להרחבה ולמטה על העטיפה המורחבת או הכותרת לסגירה.","Total listening time":"זמן האזנה כולל","qualified":"נגינות שנכללו","active days":"ימי פעילות","TOP SONG":"השיר המוביל","TOP ARTIST":"האמן המוביל","YOUR LISTENING MIX":"תמהיל ההאזנה שלך","How you listen":"הרגלי ההאזנה שלך","Average active day":"ממוצע ליום פעילות","Top artist share":"חלקו של האמן המוביל","Other listening":"האזנות אחרות","Listening time by artist":"זמן האזנה לפי אמן","Share of listening time by artist":"חלוקת זמן האזנה לפי אמן","Your favorite artists will appear here.":"האמנים המועדפים שלך יופיעו כאן.","Your recent listening will appear here.":"ההאזנות האחרונות שלך יופיעו כאן.","Your top songs will appear here.":"השירים המובילים שלך יופיעו כאן.","Tracking enabled · charts show the last 31 calendar days of your selected period (UTC)":"המעקב פעיל · התרשימים מציגים את 31 הימים האחרונים בתקופה שנבחרה (UTC)","Tracking is off. Enable it to begin your listening history.":"המעקב כבוי. הפעילו אותו כדי להתחיל לתעד האזנות.","Why isn't it working?":"למה זה לא עובד?","Run checks":"הפעלת בדיקות","Check every link and available updates without changing settings.":"בדיקת החיבורים והעדכונים הזמינים ללא שינוי הגדרות.","Retry":"ניסיון חוזר","Check connection":"בדיקת חיבור","Command not delivered":"הפקודה לא נשלחה","Delivery not confirmed":"מסירת הפקודה לא אושרה","The PC may already have received this command. Check its state before repeating.":"ייתכן שהמחשב כבר קיבל את הפקודה. בדקו את מצבו לפני ניסיון חוזר.","The connection is unavailable or the command was refused. Nothing was queued.":"החיבור אינו זמין או שהפקודה נדחתה. דבר לא נוסף לתור.","The command expired before delivery.":"תוקף הפקודה פג לפני המסירה.","Your phone does not have permission for this action.":"אין לטלפון הרשאה לפעולה זו.","Chrome extension":"תוסף Chrome","First broken link:":"החיבור הראשון שנכשל:","Some checks could not be confirmed.":"לא ניתן לאמת חלק מהבדיקות.","All available connection checks passed.":"כל בדיקות החיבור הזמינות הצליחו.","Running connection and update checks…":"בודק חיבורים ועדכונים…","Phone network is available.":"הטלפון מחובר לרשת.","Phone has no network connection.":"אין חיבור לרשת בטלפון.","Relay is not authenticated or connected.":"שרת הממסר אינו מחובר או מאומת.","Not checked.":"לא נבדק.","Waiting for relay response.":"ממתין לתשובת שרת הממסר.","Authenticated relay responded.":"שרת הממסר המאומת הגיב.","Chrome background helper connected.":"תוסף הרקע של Chrome מחובר.","Chrome extension helper is offline.":"תוסף הרקע של Chrome אינו מחובר.","No connected YouTube Music or YouTube tab.":"אין לשונית YouTube Music או YouTube מחוברת.","Checking the live music tab.":"בודק את לשונית המוזיקה הפעילה.","Fresh Windows status received.":"התקבל מצב עדכני של Windows.","Windows companion is offline.":"יישום Windows אינו מחובר.","Owner access required.":"נדרשת גישת מנהל.","Up to date.":"מעודכן.","Music tab responded; player found.":"לשונית המוזיקה הגיבה והנגן נמצא.","Music tab responded; no active player yet.":"לשונית המוזיקה הגיבה אך אין נגן פעיל.","Tab connected but page bridge did not respond.":"הלשונית מחוברת אך ממשק הדף לא הגיב.","Tab did not confirm the live probe.":"הלשונית לא אישרה את הבדיקה.","No connected music tab.":"אין לשונית מוזיקה מחוברת.","Relay disconnected during the check.":"שרת הממסר התנתק במהלך הבדיקה.","Relay did not answer the diagnostic request.":"שרת הממסר לא ענה לבקשת האבחון.","Playback connected; background helper unavailable.":"הנגן מחובר אך תוסף הרקע אינו זמין.","Connected; no fresh Windows snapshot.":"מחובר אך אין מצב Windows עדכני.","Could not verify the latest version.":"לא ניתן לאמת את הגרסה האחרונה.","Could not verify the installed payload.":"לא ניתן לאמת את גרסת הקוד המותקנת.","Windows and extension updates":"עדכוני Windows והתוסף","Live update checks unavailable or disabled.":"בדיקות עדכונים אינן זמינות או כבויות.","Update checks":"בדיקות עדכונים","Update check timed out; refresh status before trying again.":"בדיקת העדכונים נכשלה עקב פסק זמן. רעננו לפני ניסיון נוסף.","Windows companion update":"עדכון יישום Windows","Chrome shell update":"עדכון מעטפת Chrome","Update check failed.":"בדיקת העדכון נכשלה.","Latest version could not be confirmed.":"לא ניתן לאמת את הגרסה האחרונה.","Passed":"עבר","Failed":"נכשל","Unconfirmed":"לא אומת","Suggested next step":"הצעד הבא המומלץ","Restore Wi-Fi or mobile data on your phone.":"חברו מחדש את הטלפון ל-Wi-Fi או לרשת סלולרית.","Check your relay URL and access code, then reconnect.":"בדקו את כתובת שרת הממסר וקוד הגישה והתחברו מחדש.","Open Chrome and verify the extension helper is enabled.":"פתחו את Chrome וודאו שתוסף הרקע מופעל.","Open or reload YouTube Music or YouTube on your PC.":"פתחו או רעננו את YouTube Music או YouTube במחשב.","Check that Windows companion is running and its relay connection is enabled.":"ודאו שיישום Windows פועל ושחיבור הממסר שלו מופעל.","Could not send update check.":"לא ניתן לשלוח בדיקת עדכונים.","First-time setup guide":"מדריך התקנה ראשונית","Relay, Chrome, Windows and phone, step by step":"שרת ממסר, Chrome, Windows וטלפון, שלב אחר שלב","Install or connect another device without resetting this one":"התקנה או חיבור של מכשיר נוסף בלי לאפס מכשיר זה","Set up YTM Remote":"הגדרת YTM Remote","Choose your setup":"בחרו את סוג ההתקנה","Start from scratch or connect to a remote that already works.":"התחילו מההתחלה או התחברו לשלט שכבר פועל.","New owner setup":"התקנה חדשה למנהל","Deploy your relay and install the extension. Windows companion is optional.":"הגדירו שרת ממסר והתקינו את התוסף. יישום Windows אופציונלי.","Existing owner setup":"התקנת מנהל קיימת","Use the token and access code you already have.":"השתמשו בטוקן ובקוד הגישה הקיימים.","Join another phone":"חיבור לטלפון אחר","Use a one-time pairing code from the owner.":"השתמשו בקוד צימוד חד-פעמי מהמנהל.","Your relay":"שרת הממסר שלך","1. Prepare your relay":"1. הכינו את שרת הממסר","The relay forwards commands between your phone and PC. Only enter credentials into a relay you own or trust.":"שרת הממסר מעביר פקודות בין הטלפון למחשב. הזינו פרטי גישה רק בשרת שבבעלותכם או שאתם סומכים עליו.","Current relay address":"כתובת שרת הממסר הנוכחית","Copy address":"העתקת כתובת","Check relay":"בדיקת שרת הממסר","Deploy the server directory from the Windows companion branch on your own HTTPS host.":"פרסו את תיקיית server מענף Windows companion בשרת HTTPS שלכם.","Set separate strong ACCESS_CODE and PC_CODE values in the hosting environment. Keep them private.":"הגדירו ערכים חזקים ונפרדים עבור ACCESS_CODE ו-PC_CODE בסביבת האחסון ושמרו על סודיותם.","Optional: configure Neon for persistent data.":"אופציונלי: הגדירו Neon לשמירה מתמשכת של נתונים.","Open relay installation guide ↗":"פתיחת מדריך התקנת שרת הממסר ↗","Connect Chrome":"חיבור Chrome","2. Install the Chrome extension":"2. התקינו את תוסף Chrome","On a new PC, install the extension from the trusted project source. Skip this if the extension already works.":"במחשב חדש התקינו את התוסף ממקור הפרויקט המהימן. דלגו אם התוסף כבר פועל.","Extract the extension to a permanent folder. Open chrome://extensions, enable Developer mode and choose Load unpacked.":"חלצו את התוסף לתיקייה קבועה. פתחו chrome://extensions, הפעילו מצב מפתח ובחרו טעינת תוסף לא ארוז.","Enable Allow User Scripts where required by Chrome. Open the extension options and set a local settings password.":"אפשרו סקריפטים של משתמש לפי דרישת Chrome. פתחו את הגדרות התוסף וקבעו סיסמה מקומית.","Enter your relay address and PC_CODE. Generate a room token, save and connect.":"הזינו כתובת שרת ממסר ו-PC_CODE. צרו טוקן לחדר, שמרו והתחברו.","Open YouTube Music in Chrome on the PC.":"פתחו את YouTube Music ב-Chrome במחשב.","Official extension download ↗":"הורדת התוסף הרשמי ↗","Chrome installation guide ↗":"מדריך התקנת Chrome ↗","Already installed? Do not uninstall or move the extension folder.":"כבר מותקן? אל תסירו את התוסף ואל תעבירו את תיקייתו.","3. Optional Windows companion":"3. יישום Windows אופציונלי","Provides Windows audio, Chrome launch, native status and signed remote updates. Music controls work without it.":"מספק בקרת שמע, הפעלת Chrome, מצב Windows ועדכונים חתומים. בקרת מוזיקה פועלת גם בלעדיו.","Verify the official publisher certificate fingerprint with the maintainer before trusting the certificate. This is normally a one-time step on a new PC.":"אמתו את טביעת האצבע של תעודת המפרסם מול מתחזק הפרויקט לפני מתן אמון. בדרך כלל זהו שלב חד-פעמי במחשב חדש.","Open the signed App Installer package from the official companion release.":"פתחו את חבילת App Installer החתומה מהגרסה הרשמית.","In companion settings, enable the relay connection and enter the same relay URL, room token and PC_CODE. Enable only the permissions you want.":"בהגדרות היישום הפעילו חיבור לשרת והזינו אותה כתובת, טוקן לחדר ו-PC_CODE. הפעילו רק את ההרשאות הרצויות.","Official Windows companion download ↗":"הורדת יישום Windows הרשמי ↗","Certificate and installation guide ↗":"מדריך תעודה והתקנה ↗","Already installed? Keep your current package, settings and certificate. No reinstall is needed.":"כבר מותקן? שמרו על החבילה, ההגדרות והתעודה הקיימות. אין צורך בהתקנה מחדש.","Connect your phone":"חיבור הטלפון","Pair your phone":"צימוד הטלפון","After connecting":"לאחר החיבור","Open Settings → System Center → Why isn't it working? to verify your connection and available updates. Then personalize your phone from Settings.":"פתחו הגדרות ← מרכז מערכת ← למה זה לא עובד? כדי לבדוק את החיבור והעדכונים. לאחר מכן התאימו את הטלפון מההגדרות.","This phone is already configured. Finishing this guide will not replace its credentials or change the PC.":"טלפון זה כבר מוגדר. סיום המדריך לא יחליף את פרטי הגישה או ישנה את המחשב.","Finish":"סיום","Continue to connection":"המשך לחיבור","Continue / skip":"המשך / דילוג","Ask the owner to open Settings → Phones → Pair another phone. Enter the one-time code on the next screen.":"בקשו מהמנהל לפתוח הגדרות ← טלפונים ← צימוד טלפון נוסף. הזינו את הקוד החד-פעמי במסך הבא.","On the next screen, paste the room token from the Chrome extension. If the relay asks for an access code, use ACCESS_CODE, not PC_CODE.":"במסך הבא הדביקו את הטוקן מתוסף Chrome. אם שרת הממסר מבקש קוד גישה, השתמשו ב-ACCESS_CODE ולא ב-PC_CODE.","Relay address copied.":"כתובת שרת הממסר הועתקה.","Copy the address shown above.":"העתיקו את הכתובת המוצגת למעלה.","Relay responded. Authentication and PC connections are checked after pairing.":"שרת הממסר הגיב. האימות וחיבור המחשב נבדקים לאחר החיבור.","Relay unavailable. Check your hosting service or try again.":"שרת הממסר אינו זמין. בדקו את שירות האחסון או נסו שוב.","Full remote":"שלט מלא","Automatic OTA updates and optional Windows companion controls.":"עדכוני OTA אוטומטיים ובקרות Windows אופציונליות.","Basic remote":"שלט בסיסי","Manual updates, bundled code, no User Scripts permission.":"עדכונים ידניים, קוד מקומי, ללא הרשאת User Scripts.","OTA remote":"שלט OTA","Automatic code updates without the Windows companion.":"עדכוני קוד אוטומטיים ללא יישום Windows.","Deploy the server directory from main on your own HTTPS host.":"פרסו את תיקיית server מענף main בשרת HTTPS שלכם.","Download Basic extension":"הורדת התוסף הבסיסי","Open the extension options and set a local settings password. No User Scripts permission is needed.":"פתחו את הגדרות התוסף וקבעו סיסמה מקומית. אין צורך בהרשאת User Scripts.","Local bundled code":"קוד מקומי","Manual updates only.":"עדכונים ידניים בלבד.","Optional companion not installed.":"יישום Windows האופציונלי אינו מותקן.","Optional":"אופציונלי","Not required":"לא נדרש","Basic uses locally bundled scripts.":"הגרסה הבסיסית משתמשת בקוד מקומי."};
Object.assign(phoneHebrew,{"Files":"קבצים","PC files · Read only":"קבצי המחשב · צפייה בלבד","Desktop":"שולחן העבודה","Documents":"מסמכים","Downloads":"הורדות","Recent":"אחרונים","Favorites":"מועדפים","Search current folder":"חיפוש בתיקייה","Sort files":"מיון קבצים","Name":"שם","Date":"תאריך","Size":"גודל","Open a permitted folder to view files.":"יש לפתוח תיקייה מורשית כדי לצפות בקבצים.","Choose a folder. Files are read only.":"בחרו תיקייה. הקבצים לקריאה בלבד.","Connect to your Windows PC first.":"יש להתחבר תחילה למחשב Windows.","Loading from your PC…":"טוען מהמחשב…","No response. Check the companion version or connection.":"אין תגובה. בדקו את גרסת היישום ואת החיבור.","Could not request files securely.":"לא ניתן לבקש קבצים בצורה מאובטחת.","Could not open this preview securely.":"לא ניתן לפתוח תצוגה מקדימה בצורה מאובטחת.","File access is disabled on Windows.":"הגישה לקבצים כבויה במחשב.","Windows companion is offline.":"יישום המחשב אינו מחובר.","Update the Windows companion to enable file previews.":"יש לעדכן את יישום המחשב כדי לצפות בקבצים.","Text preview; original formatting may differ.":"תצוגת טקסט בלבד; ייתכנו הבדלים בעיצוב המקורי.","Reflowed Word preview; page layout may differ.":"תצוגת Word מותאמת למסך; פריסת העמוד עשויה להיות שונה.","Read-only preview. Original file unchanged.":"צפייה בלבד. הקובץ המקורי לא השתנה.","Close preview":"סגירת תצוגה","Previous page":"עמוד קודם","Next page":"עמוד הבא","Back":"חזרה","No matching files.":"אין קבצים תואמים.","items":"פריטים","Read only":"קריאה בלבד"});
Object.assign(phoneHebrew,{"Original page layout":"פריסת העמוד המקורית","Approximate layout · original Word print layout unavailable":"תצוגה משוערת · פריסת Word המקורית אינה זמינה","Loading page…":"טוען עמוד…","Zoom in":"הגדלה","Zoom out":"הקטנה","Fit page":"התאמה לעמוד"});
Object.assign(phoneHebrew,{"Original Word layout unavailable":"פריסת Word המקורית אינה זמינה","No approximate document is shown. The original file was not changed.":"לא מוצגת תצוגה משוערת. הקובץ המקורי לא השתנה.","Microsoft Word is not available on this PC.":"Microsoft Word אינו זמין במחשב זה.","Exact preview blocked: this document contains active content, linked content, unsupported fields, or invalid XML.":"התצוגה המקורית נחסמה: המסמך מכיל תוכן פעיל, קישורים חיצוניים, שדות לא נתמכים או XML לא תקין.","Word could not start an isolated preview instance. Close Word if convenient and retry.":"לא ניתן להפעיל מופע Word נפרד. אם אפשר, סגרו את Word ונסו שוב.","Word could not open the temporary document copy.":"Word לא הצליח לפתוח את עותק המסמך הזמני.","Word could not export the document to PDF.":"Word לא הצליח לייצא את המסמך ל-PDF.","The temporary preview file could not be accessed.":"לא ניתן לגשת לקובץ התצוגה הזמני.","Word preview timed out. Retry after Word is ready.":"תם הזמן ליצירת התצוגה. נסו שוב כאשר Word זמין.","Word could not create an exact preview.":"Word לא הצליח ליצור תצוגה מקורית.","Word exported the document, but its PDF page could not be displayed.":"Word ייצא את המסמך, אך לא ניתן להציג את עמוד ה-PDF.","Update the Windows companion for exact Word page rendering.":"יש לעדכן את יישום המחשב כדי להציג את פריסת Word המקורית."});
Object.assign(phoneHebrew,{"Favorites saved on your PC.":"המועדפים נשמרו במחשב.","Update the Windows companion to save favorites.":"יש לעדכן את יישום המחשב כדי לשמור מועדפים.","Add to favorites":"הוספה למועדפים","Remove from favorites":"הסרה מהמועדפים","Favorites limit reached (100 files).":"הגעתם למגבלת 100 קבצים מועדפים.","Could not save or load favorites. The original files were not changed.":"לא ניתן לשמור או לטעון מועדפים. הקבצים המקוריים לא השתנו."});
Object.assign(phoneHebrew,{"Live updates: on":"עדכונים חיים: פועל","Live updates: off":"עדכונים חיים: כבוי","Live updates paused":"עדכונים חיים מושהים","In foreground on PC":"בחזית במחשב","Open in Word on PC":"פתוח ב-Word במחשב","Word is closed":"Word סגור","Word activity unavailable":"מצב Word אינו זמין","Saved file sync":"סנכרון קובץ שמור","Unsaved changes":"שינויים שלא נשמרו","Changed recently":"השתנה לאחרונה","Live unsaved Word snapshot":"תצוגת Word חיה לפני שמירה","Unsaved snapshot unavailable · showing saved version":"תצוגה לפני שמירה אינה זמינה · מוצגת גרסה שמורה","Saved version · unsaved preview disabled on PC":"גרסה שמורה · צפייה לפני שמירה כבויה במחשב","Latest saved version":"הגרסה השמורה האחרונה","Unsaved preview disabled on PC.":"צפייה לפני שמירה כבויה במחשב.","Update the Windows companion for live document sync.":"יש לעדכן את יישום המחשב לסנכרון מסמכים חי."});
Object.assign(phoneHebrew,{
  'Next backup available':'הגיבוי הבא זמין',
  'This relay only, since startup or UTC midnight.':'רק פעילות השרת הזה, מההפעלה או מחצות לפי UTC.',
  'Cloud Manager':'ניהול ענן',
  'Providers, quotas, replication and backups':'ספקים, מכסות, שכפול וגיבויים',
  'Primary database':'מסד נתונים ראשי',
  'Cloud topology':'מפת תשתית הענן',
  'No verified backup has been reported for this provider.':'טרם דווח גיבוי מאומת עבור ספק זה.',
  'A previous verification does not certify current availability.':'אימות קודם אינו מבטיח זמינות נוכחית.',

  'Some functions may be unavailable until safe ownership and database access are restored.':'ייתכן שחלק מהפעולות לא יהיו זמינות עד לשחזור הבעלות הבטוחה והגישה למסד הנתונים.',
  'Already authenticated owner phones may still use basic playback when the PC is connected, and check connection diagnostics.':'טלפוני מנהל שכבר מחוברים ומאומתים עשויים להמשיך לשלוט בנגינה בסיסית כשהמחשב מחובר, ולבדוק את תקינות החיבור.',
  'New sign-ins, guest commands, sensitive settings, documents, browser and PC controls, and persistent writes require verified database access.':'כניסות חדשות, פקודות אורח, הגדרות רגישות, מסמכים, שליטה בדפדפן ובמחשב וכתיבות קבועות דורשים גישה מאומתת למסד הנתונים.',
  'No verified checkpoint is available for this adapter.':'אין נקודת סנכרון מאומתת עבור מתאם זה.',
  'Not eligible to become the primary database.':'אינו כשיר להפוך למסד הנתונים הראשי.',
  'Emergency queue status is unavailable.':'מצב תור החירום אינו זמין.',
  'Detailed topology is unavailable on this relay version.':'מפת התשתית המפורטת אינה זמינה בגרסת ממסר זו.',
  'Read only':'קריאה בלבד',
  'Emergency':'מצב חירום',
  'Quarantined':'בבידוד',
  'Durably queued':'נשמרו בתור עמיד',
  'Pending confirmation':'ממתינים לאישור',
  'Requires conflict resolution':'דורשים פתרון התנגשויות',
  'Replayed operations':'פעולות ששוחזרו',
  'Queue capacity':'קיבולת התור',
  'Last replay':'שחזור פעולות אחרון',
  'Recovery progress':'התקדמות ההתאוששות',
  'Provider':'ספק',
  'Phase':'שלב',
  'Catch up':'השלמת פערים',

  'Resilience mode':'מצב שרידות',
  'Ownership witness':'עד בלעדיות הכתיבה',
  'Ownership uncertain':'בלעדיות הכתיבה אינה ודאית',
  'Writer ownership':'בלעדיות הכתיבה',
  'Verified write fences':'מנגנוני הגנת כתיבה שאומתו',
  'Coverage unavailable':'נתוני הכיסוי אינם זמינים',
  'Automatic failover requires confirmed writer ownership.':'מעבר אוטומטי בעת תקלה מחייב אימות של בלעדיות הכתיבה.',
  'Degraded':'תפקוד חלקי',
  'Primary':'ראשי',
  'Witness':'עד בלעדיות',
  'Archive':'ארכיון',
  'Unverified':'טרם אומת',
  'Failover eligibility':'כשירות למעבר בעת תקלה',
  'Eligible':'כשיר',
  'Ineligible':'אינו כשיר',
  'Verification required':'נדרש אימות',
  'Shares a failure domain with the witness':'כשל אצל ספק זה עלול להשבית גם את עד הבלעדיות',
  'Adapter disabled':'מתאם מושבת',
  'Adapter topology is unavailable.':'מפת המתאמים אינה זמינה.',
  'Provider details':'פרטי הספק',
  'Emergency queue':'תור חירום',
  'Queued operations':'פעולות בתור',
  'Emergency operations are currently unavailable.':'פעולות חירום אינן זמינות כעת.',
  'Providers':'ספקים',
  'No record yet':'אין רישום עדיין',
  'Provider status is unavailable.':'מצב הספקים אינו זמין.',
  'requests today (UTC)':'בקשות היום (UTC)',
  'Requests paused until':'הבקשות מושהות עד',
  'Replica verified':'העותק המשוכפל אומת',
  'Budgets count application requests on this relay during the UTC day. Check your provider for billing and plan limits.':'המכסות סופרות בקשות יישום בממסר במהלך היממה לפי UTC. פרטי חיוב ומגבלות החבילה מופיעים אצל הספק.',
  'Cache and recovery':'מטמון והתאוששות',
  'Cache hits':'בקשות שנענו מהמטמון',
  'Cache misses':'בקשות ללא נתונים במטמון',
  'Read recoveries':'קריאות ששוחזרו',
  'Pending replication':'ממתינים לשכפול',
  'Pending layout copies':'עותקי פריסה בהמתנה',
  'Pending database operations':'פעולות מסד נתונים בהמתנה',
  'Encrypted backup':'גיבוי מוצפן',
  'Replication and failover':'שכפול ומעבר בעת תקלה',
  'Failover readiness':'מוכנות למעבר בעת תקלה',
  'Not ready':'לא מוכן',
  'Replication lag':'עיכוב בשכפול',
  'Replication epoch':'דור השכפול',
  'Replication cursor':'מיקום בשכפול',
  'Tables in scope':'טבלאות בשכפול',
  'Last verification':'אימות אחרון',
  'Replication status is unavailable.':'מצב השכפול אינו זמין.',
  'Automatic failover requires a verified, synchronized replica.':'מעבר אוטומטי בעת תקלה מחייב עותק מסונכרן ומאומת.',
  'Sync now':'סנכרון עכשיו',
  'Verify replicas':'אימות עותקים',
  'Next replica check available':'בדיקת העותקים הבאה זמינה',
  'Projected requests today':'תחזית בקשות להיום',
  'Budget pressure':'ניצול המכסה',
  'Latency':'זמן תגובה',
  'Normal':'תקין',
  'Watch':'מתקרב למגבלה',
  'Critical':'קריטי',
  'Routing history':'היסטוריית ניתוב',
  'No routing events recorded.':'טרם נרשמו אירועי ניתוב.',
  'Run backup':'הפעלת גיבוי',
  'Scheduled':'מתוזמן',
  'Running':'מתבצע',
  'Verified':'אומת',
  'Not configured':'לא הוגדר',
  'Syncing':'מסתנכרן',
  'Blocked':'חסום',
  'Dirty':'ממתין לסנכרון',
  'Disabled':'מושבת',
  'Failover':'מעבר בעת תקלה',
  'Failback':'חזרה למסד הנתונים המקורי',
  'Quota pressure':'התקרבות למכסה',
  'Source unavailable':'מסד המקור אינו זמין',
  'Replica unavailable':'העותק המשוכפל אינו זמין',
  'Verification failed':'האימות נכשל',
  'Recovered':'שוחזר',
  'Write pending':'כתיבה בהמתנה',
  'Last refreshed':'רענון אחרון',
  'Failover ready':'מוכן למעבר בעת תקלה',
  'Failover not ready':'לא מוכן למעבר בעת תקלה',
  'Replication details':'פרטי השכפול',
  'Independent authority preparation':'הכנה לבעלות עצמאית',
  'Waiting for verified database pair':'ממתין לצמד מסדי נתונים מאומת',
  'Read-only pair verified':'צמד אומת לקריאה בלבד',
  'Historical pair verification':'אימות היסטורי של הצמד',
  'Last checked':'בדיקה אחרונה',
  'Pair verification unconfirmed':'אימות הצמד טרם אושר',
  'Preparation gate':'תנאי הכנה',
  'Current write authority is not verified':'הרשאת הכתיבה הנוכחית טרם אומתה',
  'Waiting for a sealed checkpoint':'ממתין לנקודת סנכרון חתומה',
  'Waiting for genuine application activity':'ממתין לפעילות אמיתית באפליקציה',
  'Provider connection unavailable':'חיבור לספק אינו זמין',
  'Provider quota telemetry unconfirmed':'נתוני המכסה של הספק לא אומתו',
  'Provider safety reserve unconfirmed':'מרווח הבטיחות אצל הספק לא אומת',
  'Witness row-budget reserve unconfirmed':'מרווח מכסת השורות של מנגנון הבעלות לא אומת',
  'Preparation evidence unavailable':'נתוני ההכנה אינם זמינים',
  'Preparation prerequisites currently observed':'תנאי ההכנה נצפו כעת',
  'Earliest next proof attempt':'מועד האימות המוקדם ביותר',
  'A new proof runs only after an ordinary verified checkpoint, not on a timer alone.':'אימות חדש מתבצע רק לאחר נקודת סנכרון מאומתת רגילה, ולא על סמך טיימר בלבד.',
  'Read-only preparation never authorizes a new writer. Remote qualification, independent journal, legacy retirement and backup verification are still required.':'הכנה לקריאה בלבד אינה מאשרת כותב חדש. עדיין נדרשים אימות ספקים מרוחק, יומן עצמאי, סיום בטוח של הבעלות הישנה ואימות גיבויים.',
  'Capacity for elective failover':'קיבולת למעבר יזום',
  'Incomplete capacity evidence':'נתוני קיבולת חלקיים או חסרים',
  'Reference estimate':'אומדן לפי מכסת ייחוס',
  'Automatic failback requires materially greater verified capacity, in addition to ownership and cooldown checks.':'חזרה אוטומטית דורשת קיבולת מאומתת גבוהה משמעותית, בנוסף לבדיקות הבעלות וזמן ההמתנה.',
  'Role':'תפקיד',
  'Diagnostics':'אבחון',
  'Provider usage':'שימוש אצל הספק',
  'Provider usage data unavailable':'נתוני השימוש אצל הספק אינם זמינים',
  'Provider-reported usage':'שימוש שדווח על ידי הספק',
  'Measured resource usage':'שימוש שנמדד במשאב',
  'Free tier reference':'מכסת החבילה החינמית להשוואה',
  'Free tier reference used':'שיעור השימוש ממכסת הייחוס',
  'Remaining to free tier reference':'יתרה עד למכסת הייחוס',
  'Provider quota limit':'מכסת הספק',
  'Provider quota used':'שיעור השימוש במכסת הספק',
  'Remaining allowance':'יתרה זמינה',
  'Quota reset':'איפוס מכסה',
  'Reset time passed':'מועד האיפוס חלף',
  'Reset time unavailable':'מועד האיפוס אינו זמין',
  'Last successful usage refresh':'עדכון שימוש מוצלח אחרון',
  'Next usage check':'בדיקת השימוש הבאה',
  'Provider quota pressure':'מצב מכסת הספק',
  'Compute state':'מצב המחשוב',
  'Last observed idle':'מועד ההמתנה האחרון שנצפה',
  'Idle':'במצב המתנה',
  'Active':'פעיל',
  'Database scope':'מסד נתונים',
  'Account scope':'חשבון',
  'Project scope':'פרויקט',
  'Branch scope':'ענף',
  'Usage source unavailable':'מקור נתוני השימוש אינו זמין',
  'Estimated consumption':'אומדן צריכה',
  'The estimate uses 0.25 CU and a 5-minute idle window for activity observed since relay start.':'האומדן מבוסס על 0.25 יחידות מחשוב ועל חלון המתנה של 5 דקות, לפי הפעילות שנמדדה מאז הפעלת הממסר.',
  'Daily usage':'שימוש יומי',
  'Monthly usage':'שימוש חודשי',
  'Current storage':'אחסון נוכחי',
  'Compute':'מחשוב',
  'Storage':'אחסון',
  'Rows read':'שורות שנקראו',
  'Rows written':'שורות שנכתבו',
  'Reads':'קריאות',
  'Writes':'כתיבות',
  'Lists':'פעולות הצגת רשימה',
  'Deletes':'מחיקות',
  'Commands':'פקודות',
  'Daily commands':'פקודות יומיות',
  'CUh':'שעות יחידת מחשוב',
  'MB':'מ״ב',
  'rows':'שורות',
  'requests':'בקשות',
  'commands':'פקודות',
  'ms':'מ״ש',
  'Usage':'שימוש',
  'Estimated usage':'אומדן שימוש',
  'Estimated exhaustion':'מועד משוער למיצוי המכסה',
  'Sample time':'מועד המדידה',
  'Usage history':'היסטוריית שימוש',
  'Relay request budget':'מכסת בקשות בממסר',
  'Requests today (UTC)':'בקשות היום (UTC)',
  'Relay request history':'היסטוריית בקשות בממסר',
  'Provider usage and relay request budgets use separate measurements. Free tier limits are shown for reference.':'השימוש אצל הספק ומכסת הבקשות בממסר נמדדים בנפרד. מגבלות החבילה החינמית מוצגות להשוואה.',
  'Latest backup':'גיבוי אחרון',
  'Backup history':'היסטוריית גיבויים',
  'No backups recorded.':'טרם נרשמו גיבויים.',
  'Recovery history':'היסטוריית התאוששות',
  'No recovery events recorded.':'טרם נרשמו אירועי התאוששות.',
  'Notification preferences':'העדפות התראות',
  'Cloud notifications':'התראות ענן',
  'Notification preferences unavailable':'העדפות ההתראות אינן זמינות',
  'Quota warnings':'אזהרות על מכסה',
  'Provider outages':'השבתות ספקים',
  'Synchronization failures':'תקלות סנכרון',
  'Failover and failback':'מעבר בעת תקלה וחזרה למסד המקורי',
  'Backup failures':'תקלות גיבוי',
  'Analytics access denied':'אין הרשאה לקריאת נתוני שימוש',
  'Account totals unavailable for this scope.':'אין נתונים על כלל החשבון בטווח זה.',
  'CPU hours':'שעות מעבד',
  'Delayed project telemetry. Billed compute may differ.':'מדידת הפרויקט מתעדכנת באיחור. נתוני החיוב עשויים להיות שונים.',
  'Cloud authorization unavailable. Live playback only.':'אימות הענן אינו זמין. ניתן לשלוט בנגינה בזמן אמת בלבד.',
  'Network transfer':'תעבורה יוצאת',
  'Provider quota':'מכסת הספק',
  'Peak namespace storage today':'שיא נפח האחסון במרחב השמות היום',
  'Analytics unavailable':'נתוני הניתוח אינם זמינים',
  'Rate limited':'קצב הבקשות הוגבל',
  'Resource unmatched':'לא נמצאה התאמה למשאב',
  'No samples':'אין דגימות זמינות',
  'Partial':'נתונים חלקיים',
  'Management key missing':'חסר מפתח הניהול',
  'Measured only':'מדידה מקומית בלבד',
  'Available':'זמין',
  'Stale':'לא עדכני',
  'Backup failed':'הגיבוי נכשל',
  'Backup verified':'הגיבוי אומת',
  'Replica recovered':'העותק המשוכפל שוחזר',
  'Provider down':'הספק אינו זמין',
  'Provider up':'הספק חזר לפעילות',
  'Sync failed':'הסנכרון נכשל',
  'Sync recovered':'הסנכרון חזר לפעילות',
  'Quota warning':'אזהרת מכסה',
  'Quota critical':'המכסה קרובה למיצוי',
  'Optional checks paused to conserve quota.':'בדיקות לא חיוניות הושהו כדי לחסוך במכסה.',
  'Cloud quota warning':'אזהרת מכסת ענן',
  'Cloud quota critical':'מכסת הענן קרובה למיצוי',
  'Cloud provider unavailable':'ספק הענן אינו זמין',
  'Cloud provider recovered':'ספק הענן חזר לפעילות',
  'Cloud synchronization failed':'סנכרון הענן נכשל',
  'Cloud synchronization recovered':'סנכרון הענן חזר לפעילות',
  'Cloud failover':'מעבר למסד נתונים חלופי',
  'Cloud failback':'חזרה למסד הנתונים המקורי',
  'Encrypted backup failed':'הגיבוי המוצפן נכשל',
  'Encrypted backup recovered':'הגיבוי המוצפן חזר לפעילות',
  'System alert':'התראת מערכת',
  'Read recovery':'שחזור קריאה',
  'Budget exhausted':'המכסה מוצתה',
  'Cooldown':'הבקשות מושהות זמנית',
  'Pending':'בהמתנה',
  'Standby':'מסד נתונים בכוננות',
  'Repair':'תיקון',
  'Layout cache':'מטמון פריסה',
  'Layout replica':'עותק משוכפל של הפריסה',
  'PostgreSQL replica':'עותק משוכפל של PostgreSQL',
  'Encrypted snapshots':'תמונות מצב מוצפנות',
  'PostgreSQL replica · Encrypted snapshots':'עותק משוכפל של PostgreSQL · תמונות מצב מוצפנות',
  'Primary database · Encrypted snapshots':'מסד נתונים ראשי · תמונות מצב מוצפנות',
  'Writer election · Layout replica':'בחירת מסד לכתיבה · עותק משוכפל של הפריסה'
});
Object.assign(phoneHebrew,{"Portable shadow copy":"עותק צל נייד","A verified shadow is a data copy, not an authorized writer.":"עותק צל מאומת הוא עותק נתונים, ולא כותב מורשה.","Portable shadow synchronization is disabled until its provider is verified.":"סנכרון עותק הצל מושבת עד לאימות הספק.","Shadow rows":"רשומות בעותק הצל","This shadow is behind the current writer checkpoint.":"עותק הצל מפגר אחרי נקודת הביקורת של הכותב הנוכחי.","Initialize shadow copy":"אתחול עותק צל","Create a read-only shadow copy in this provider? The existing primary and user data will not be changed.":"ליצור עותק צל לקריאה בלבד אצל ספק זה? בסיס הנתונים הראשי ונתוני המשתמש לא ישתנו.","Unprovisioned":"טרם אותחל","Owner initialization required":"נדרש אתחול בעלים","Source not sealed":"המקור טרם אומת","Seal changed":"נקודת הביקורת השתנתה","Schema mismatch":"מבנה מסד לא תואם","Quota reserved":"המכסה שמורה","Adapter unavailable":"מתאם לא זמין","Already provisioned":"כבר אותחל","Capture":"לכידת נתונים","Copying":"מעתיק","Deferred":"נדחה"});

Object.assign(phoneHebrew,{"Cloud writes blocked to protect ownership":"כתיבה בענן נחסמה להגנה על הבעלות","Cloud write authority recovered":"הרשאת הכתיבה בענן שוחזרה","Portable shadow verification failed":"אימות עותק הצל נכשל","Portable shadow recovered":"עותק הצל שוחזר","Secondary backup copy failed":"עותק הגיבוי המשני נכשל","Secondary backup copy recovered":"עותק הגיבוי המשני שוחזר"});

Object.assign(phoneHebrew,{"Turso transaction validation":"אימות עסקאות Turso","Synthetic provider validation is not permission to become the primary database.":"אימות ספק באמצעות נתוני בדיקה אינו אישור להפוך למסד הראשי.","Validation requests":"בקשות אימות","Exact integer storage":"אחסון מספרים שלמים מדויק","Transaction rollback":"ביטול עסקה","Atomic compare and swap":"השוואה והחלפה אטומית","Fresh readback":"קריאה חוזרת עדכנית","Validation cleanup":"ניקוי נתוני בדיקה","Not run":"טרם בוצע","Proof unconfirmed":"הוכחה לא אומתה","Proof missing":"חסרה הוכחה","Proof schema mismatch":"מבנה ההוכחה אינו תואם","Previous probe unconfirmed":"בדיקה קודמת לא אומתה","Cleanup unconfirmed":"ניקוי לא אומת","Probe race":"בדיקות מתחרות","Probe unconfirmed":"בדיקה לא אומתה","Capability unconfirmed":"יכולת לא אומתה","Ownership unconfirmed":"בעלות לא אומתה","Absent":"לא קיים"});

Object.assign(phoneHebrew,{"Redis queue validation":"אימות תור Redis","Redis capability does not establish durable emergency acknowledgement.":"אימות יכולת Redis אינו הוכחה לשמירת פעולת חירום עמידה.","Provider configuration":"תצורת ספק","Queue quota verification":"אימות מכסת תור","Validation command budget":"תקציב פקודות אימות","Configuration not verified":"התצורה לא אומתה","Metadata unavailable":"נתוני ספק אינם זמינים","Resource mismatch":"משאב לא תואם","Quota unavailable":"מכסה לא זמינה","Probe eligible":"ניתן לבדוק","Quota reserve":"מכסה שמורה","Capability verified":"יכולת אומתה","Cleanup pending":"ממתין לניקוי","Unverified":"לא אומת","Ttl or not created":"תפוגה מוגדרת או שלא נוצר"});

Object.assign(phoneHebrew,{
  'Database roles and failover eligibility':'תפקידי מסדי נתונים וכשירות למעבר',
  'Only eligible synchronized standbys can take over writes. Expand a provider to see its safety evidence.':'רק עותקי גיבוי מסונכרנים וכשירים רשאים לקבל אחריות על כתיבה. פתחו ספק לצפייה בראיות הבטיחות.',
  'Token status':'מצב אסימון',
  'Policy visibility':'גישה למדיניות הרשאות',
  'D1 inventory':'רשימת משאבי D1',
  'Visible databases':'מסדי נתונים גלויים',
  'Worker inventory':'רשימת Workers',
  'Visible Workers':'Workers גלויים',
  'Capacity assessment':'הערכת מכסה',
  'Metadata checked':'מטא-נתונים נבדקו',
  'Not configured':'לא הוגדר',
  'Denied':'גישה נדחתה',
  'Unconfirmed':'לא אומת',
  'Reserve or limit reached':'סף המכסה השמורה או הגבול הושג',
  'Inventory access is incomplete or unverified.':'הגישה לרשימת המשאבים חלקית או לא אומתה.',
  'Metadata checks do not establish deployment permission or a verified billing plan.':'בדיקות מטא-נתונים אינן מוכיחות הרשאת פריסה או מסלול חיוב מאומת.',
  'Cloudflare D1 capability preflight':'בדיקת יכולות מקדימה של Cloudflare D1',
  'Atomic batch':'אצווה אטומית',
  'Worker binding':'חיבור לסביבת Worker',
  'Strong read':'קריאה עקבית',
  'Free plan confirmed':'חבילה חינמית אומתה',
  'Eviction disabled':'פינוי אוטומטי מושבת',
  'Single region':'אזור יחיד',
  'Automatic paid upgrade disabled':'שדרוג אוטומטי בתשלום מושבת',
  'Provider reports strong consistency':'הספק מדווח על עקביות חזקה',
  'Remaining commands':'פקודות שנותרו',
  'Remaining storage bytes':'נפח אחסון שנותר בבתים',
  'Durable queue confirmed':'שמירה עמידה בתור אומתה',
  'Commands executed':'פקודות שבוצעו',
  'Automatic initialization':'אתחול אוטומטי',
  'Portable shadow synchronization is disabled by deployment configuration.':'סנכרון עותק הצל מושבת בהגדרות הפריסה.',
  'Current checkpoint freshness is unconfirmed.':'עדכניות נקודת הסנכרון הנוכחית טרם אומתה.',

  'Deployment authorization permits automatic initialization only after quota and safety checks. Writer promotion remains disabled.':'הרשאת הפריסה מאפשרת אתחול אוטומטי רק לאחר בדיקות מכסה ובטיחות. קידום לכותב נשאר מושבת.',
  'Last synchronization attempt':'ניסיון סנכרון אחרון',
  'Shadow synchronization progress':'התקדמות סנכרון עותק הצל',
  'Completed batches':'אצוות שהושלמו',
  'Rows staged for insertion':'שורות שהוכנו להוספה',
  'Rows staged for removal':'שורות שהוכנו להסרה',
  'Progress counts are not a verified checkpoint or a percentage complete.':'מונה ההתקדמות אינו נקודת סנכרון מאומתת או אחוז השלמה.'
});


Object.assign(phoneHebrew,{
  'Checkpoint age at report':'גיל נקודת הסנכרון בעת הדיווח',
  'Just now':'ממש עכשיו',
  'Declared only':'הצהרת הרשאות בלבד',
  'Inactive or unconfirmed':'לא פעיל או לא אומת',
  'Not found':'לא נמצא',
  'Incomplete':'חלקי',
  'User':'משתמש',
  'Account':'חשבון',

  'Pending replication age':'משך ההמתנה לשכפול',
  'Metadata checks are read-only. No database write, Worker deployment or promotion is verified.':'בדיקות המטא-נתונים הן לקריאה בלבד. לא אומתו כתיבה למסד נתונים, פריסת Worker או קידום למסד הראשי.',
  'Billing plan evidence':'ראיות למסלול החיוב',
  'Billing metadata':'מטא-נתוני חיוב',
  'Workers subscription evidence':'ראיות למנוי Workers',
  'Visible billing inventory complete':'רשימת החיובים הגלויה מלאה',
  'Visible subscriptions are evidence only, not a guarantee of free deployment.':'המנויים הגלויים הם ראיות בלבד, ואינם מבטיחים פריסה בחינם.',
  'Explicit free evidence':'ראיות מפורשות למסלול חינמי',
  'Paid or contract evidence':'ראיות למסלול בתשלום או בחוזה',
  'Explicit free':'חינמי מפורש',
  'Paid or contract':'בתשלום או בחוזה',
  'Ambiguous':'לא חד-משמעי',
  'None':'אין',
  'Deployment policy declaration':'הצהרת מדיניות פריסה',
  'Effective deployment permission':'הרשאת פריסה בפועל',
  'Conflicting declarations':'הצהרות סותרות',
  'Account create declared':'הוצהרה הרשאת יצירה בחשבון',
  'Existing only or specific declared':'הוצהרה הרשאה קיימת או נקודתית בלבד',
  'No write declaration':'אין הצהרת הרשאת כתיבה',
  'Candidate database namespace':'מרחב מסד נתונים מועמד',
  'Namespace isolation':'בידוד מרחב מסד הנתונים',
  'Candidate database storage bytes':'אחסון מסד הנתונים המועמד בבתים',
  'Not selected':'לא נבחר',
  'Invalid candidate':'מועמד לא תקין',
  'Witness unknown':'עד הבעלות אינו ידוע',
  'Production witness not isolated':'עד הבעלות בייצור אינו מבודד',
  'Distinct visible unverified':'מועמד גלוי נפרד שטרם אומת',
  'Candidate not visible':'המועמד אינו גלוי',
  'Daily quota assessment':'הערכת מכסה יומית',
  'Below published reserve at sample':'מתחת לסף שמירת המכסה שפורסם במועד המדידה',
  'Sampled usage is not reserved emergency capacity.':'ניצול שנמדד אינו קיבולת חירום שמורה.',
  'Source advanced':'המקור התקדם',
  'Worker analytics':'מדדי שימוש Workers',
  'Target batch requests':'בקשות אצווה ליעד',
  'Source inventory pages':'דפי קריאה ממקור',
  'Verified historical':'עותק היסטורי מאומת',
  'This immutable historical checkpoint was verified, but the source has advanced. It is not a current standby or eligible writer.':'נקודת הסנכרון ההיסטורית הבלתי משתנה אומתה, אך המקור התקדם. היא אינה עותק כוננות עדכני ואינה כשירה לכתיבה.',

  'Token type':'סוג אסימון',
  'Visible database storage bytes':'אחסון מסדי נתונים גלויים בבתים',
  'Visible inventory is complete; account-wide inventory may still be permission-filtered.':'רשימת המשאבים הגלויים מלאה; ייתכן שהרשאות מגבילות את רשימת המשאבים הכוללת בחשבון.',
  'Count source':'מקור הספירה',
  'Provider reported visible':'דיווח הספק על משאבים גלויים',
  'Observed lower bound':'סף מינימלי שנצפה',
  'D1 rows read':'שורות D1 שנקראו',
  'D1 rows written':'שורות D1 שנכתבו',
  'Worker requests':'בקשות Worker',
  'Eviction not disabled':'פינוי רשומות אינו מושבת',
  'The provider can evict queue records; durable acknowledgements remain disabled.':'הספק עשוי לפנות רשומות מהתור; אישור שמירה עמידה נותר מושבת.',
  'Eviction metadata missing':'חסרים נתוני פינוי רשומות',
  'Free plan not verified':'חבילה חינמית לא אומתה',
  'Plan missing':'חסרים נתוני חבילה',
  'Single region not verified':'אזור יחיד לא אומת',
  'Database not active':'מסד הנתונים אינו פעיל',
  'Auto upgrade not disabled':'שדרוג אוטומטי אינו מושבת',
  'Command reserve':'מכסת פקודות שמורה',
  'Storage reserve':'מכסת אחסון שמורה',
  'Management credentials missing':'חסרים פרטי גישה לניהול',
  'Database identity missing':'חסרים פרטי זיהוי מסד הנתונים',
  'Management denied':'גישה לניהול נדחתה',
  'Management rate limited':'גישה לניהול מוגבלת בקצב',
  'Management resource missing':'משאב ניהול חסר',
  'Management unavailable':'שירות הניהול אינו זמין',
  'Provider health':'תקינות הספק',
  'Health probe batch time':'מועד סבב בדיקות תקינות',
  'Provider health does not establish transaction or failover capability.':'תקינות הספק אינה מוכיחה יכולת עסקאות או מעבר בעת תקלה.',
  'Per-table storage is not reported by Cloud Manager. Missing table totals are not zero.':'ניהול הענן אינו מדווח על אחסון לפי טבלה. סכומים חסרים אינם אפס.'
});

Object.assign(phoneHebrew,{
  'Isolated application preflight':'בדיקה מקדימה ליישום מבודד',
  'Reason':'סיבה',
  'Overages policy':'מדיניות חריגה בתשלום',
  'Existing live group verified':'אימות קבוצת מסדי הנתונים הפעילה',
  'Isolated test prerequisites':'תנאים מוקדמים לבדיקה מבודדת',
  'Storage bytes':'אחסון בבתים',
  'Visible usage and billing evidence are not reserved capacity.':'נתוני שימוש גלויים וראיות חיוב אינם קיבולת שמורה.',
  'This preflight does not authorize production writer promotion.':'הבדיקה המקדימה אינה מתירה קידום לכותב בייצור.',
  'Isolated synthetic application test':'בדיקת יישום מבודדת עם נתונים סינתטיים',
  'Synthetic application results are not evidence that production writes or promotion are safe.':'תוצאות הבדיקה הסינתטית אינן מוכיחות שכתיבה או קידום בייצור בטוחים.',
  'The relay protects its finite synchronization request budget. This status alone does not mean the provider quota is exhausted.':'הממסר מגן על מכסת בקשות הסנכרון המוגבלת שלו. מצב זה לבדו אינו אומר שמכסת הספק מוצתה.',
  'Free':'חינמי',
  'Verified free':'חינמי מאומת',
  'Non free or unknown':'לא חינמי או לא ידוע',
  'Metadata verified':'מטא-נתונים אומתו',
  'Database count':'מספר מסדי נתונים',
  'Bytes synchronized':'בתים שסונכרנו',
  'Metadata unconfirmed':'מטא-נתונים לא אומתו',
  'Organization unknown':'הארגון לא אומת',
  'Organization not found':'הארגון לא נמצא',
  'Organization denied':'הגישה לארגון נדחתה',
  'Organization rate limited':'קצב הגישה לארגון הוגבל',
  'Organization conflict':'התנגשות בפרטי הארגון',
  'Organization mismatch':'פרטי הארגון אינם תואמים',
  'Free plan or access unconfirmed':'החבילה החינמית או הגישה לא אומתו',
  'Inventory or usage unconfirmed':'רשימת המשאבים או נתוני השימוש לא אומתו',
  'Invalid inventory or usage':'רשימת המשאבים או נתוני השימוש אינם תקינים',
  'Ambiguous inventory':'רשימת המשאבים אינה חד-משמעית',
  'Partial inventory':'רשימת המשאבים חלקית',
  'Live database unmatched':'מסד הנתונים הפעיל אינו תואם',
  'Existing group unconfirmed':'הקבוצה הקיימת לא אומתה',
  'Creation not authorized':'יצירה לא אושרה',
  'Invalid nonce':'מזהה בדיקה לא תקין',
  'Candidate name unconfirmed':'שם המועמד לא אומת',
  'Candidate absence unconfirmed':'היעדר המועמד לא אומת',
  'Durable attempt unavailable':'אין אפשרות לשמור ניסיון בדיקה עמיד',
  'Metadata stale':'מטא-נתונים אינם עדכניים',
  'Creation unconfirmed':'היצירה לא אומתה',
  'Creation denied':'היצירה נדחתה',
  'Creation conflict':'התנגשות ביצירה',
  'Created identity unconfirmed':'זהות המשאב שנוצר לא אומתה',
  'Created inventory unconfirmed':'רשימת מסדי הנתונים לאחר היצירה לא אומתה',
  'Test database configuration unconfirmed':'תצורת מסד הבדיקה לא אומתה',
  'Ephemeral token unconfirmed':'אסימון זמני לא אומת',
  'Synthetic test unconfirmed':'הבדיקה הסינתטית לא אומתה',
  'Synthetic batch unconfirmed':'אצוות הבדיקה הסינתטית לא אומתה',
  'Absence unconfirmed':'היעדר המשאב לא אומת',
  'Schema creation':'יצירת מבנה הטבלאות',
  'Table round-trip':'כתיבה וקריאה חוזרת בטבלאות',
  'Paired-device data':'נתוני מכשירים מצומדים',
  'Calendar data':'נתוני יומן',
  'Layout data':'נתוני פריסה',
  'Document sharing data':'נתוני שיתוף מסמכים',
  'Backup data':'נתוני גיבוי',
  'Listening history data':'נתוני היסטוריית האזנה',
  'Synthetic record cleanup':'ניקוי רשומות סינתטיות'


});

Object.assign(phoneHebrew,{
  'Manual PostgreSQL promotion':'קידום ידני של PostgreSQL',
  'Reported eligible':'דווח כשיר',
  'Not eligible':'אינו כשיר',
  'Promotion target':'יעד הקידום',
  'Current writer':'כותב נוכחי',
  'Only Neon and Supabase may be manually promoted; verified safety checks are required again at execution.':'ניתן לקדם ידנית רק את Neon או Supabase; בדיקות הבטיחות המאומתות נדרשות שוב בעת הביצוע.',
  'Promote {target}':'קידום {target} למסד הראשי',
  'Switch the active PostgreSQL database to {target}? Writes may pause briefly. Safety checks will run again.':'להעביר את מסד הנתונים הפעיל PostgreSQL אל {target}? הכתיבה עשויה להיעצר זמנית. בדיקות הבטיחות יבוצעו שוב.',
  'Promotion status is stale. Refresh Cloud Manager first.':'מצב הקידום אינו עדכני. יש לרענן תחילה את ניהול הענן.',
  'Manual promotion is unavailable until a fresh eligible checkpoint is confirmed.':'קידום ידני אינו זמין עד לאימות נקודת סנכרון כשירה ועדכנית.',
  'Checking promotion safety…':'בודק את בטיחות הקידום…',
  'Promotion not confirmed. Refresh to verify the active database before trying again.':'הקידום לא אומת. יש לרענן ולוודא איזה מסד נתונים פעיל לפני ניסיון נוסף.',
  'Billing read credential source':'מקור הרשאת הקריאה של נתוני החיוב',
  'Analytics credential':'הרשאת ניתוח',
  'Primary credential':'הרשאה ראשית',
  'Primary credential billing read':'קריאת חיוב באמצעות הרשאה ראשית',
  'Analytics credential billing read':'קריאת חיוב באמצעות הרשאת ניתוח',
  'Billing credential checks are read-only evidence, not authorization to deploy.':'בדיקות הרשאת החיוב הן ראיות לקריאה בלבד ולא הרשאה לפריסה.',
  'Manual promotion result':'תוצאת הקידום הידני',
  'Promoted':'קודם',
  'Writer authority changed and was confirmed. A new synchronized standby checkpoint is still required.':'בעלות הכותב השתנתה ואומתה. עדיין נדרשת נקודת סנכרון חדשה של עותק הכוננות.',
  'The outcome is unconfirmed. Refresh to verify the active database; do not repeat the promotion.':'התוצאה לא אומתה. יש לרענן ולוודא איזה מסד נתונים פעיל; אין לחזור על הקידום.',
  'The promotion was blocked. Refresh before making another request.':'הקידום נחסם. יש לרענן לפני בקשה נוספת.',
  'Checkpoint unverified':'נקודת הסנכרון לא אומתה',
  'Target unhealthy':'יעד הקידום אינו תקין',
  'Quota unverified':'המכסה לא אומתה',
  'Cooldown':'תקופת המתנה',
  'Cooldown until':'תקופת המתנה עד',
  'Next eligible time':'זמן כשירות הבא',
  'Stale checkpoint':'נקודת סנכרון אינה עדכנית',
  'Invalid target':'יעד לא תקין',
  'Owner confirmation required':'נדרש אישור הבעלים',
  'Safety evidence':'ראיות בטיחות',
  'Checkpoint pending':'ממתין לנקודת סנכרון',
  'Promotion requires owner confirmation and a verified current checkpoint.':'קידום מחייב אישור בעלים ונקודת סנכרון נוכחית מאומתת.'


});

Object.assign(phoneHebrew,{
  'Organization slug missing':'חסר מזהה ארגון',
  'Organization slug invalid':'מזהה הארגון אינו תקין',
  'Management token missing':'חסר אסימון ניהול',
  'Management token invalid':'אסימון הניהול אינו תקין',
  'Live database url missing':'חסרה כתובת מסד הנתונים הפעיל',
  'Live database url invalid':'כתובת מסד הנתונים הפעיל אינה תקינה',
  'Source time limit':'מגבלת משך צילום המקור',
  'Source page limit':'מגבלת דפי המקור',
  'Target batch limit':'מגבלת אצוות היעד',
  'PostgreSQL source inventory pages and Turso target batch requests have separate bounded budgets.':'דפי מלאי המקור ב-PostgreSQL ובקשות אצווה ליעד Turso משתמשים במכסות נפרדות ומוגבלות.',
  'The source inventory page limit was reached; the target provider quota may still be available.':'הושגה מגבלת דפי מלאי המקור; ייתכן שמכסת ספק היעד עדיין זמינה.',
  'The target batch request limit was reached; the source page budget is separate.':'הושגה מגבלת בקשות האצווה ליעד; מכסת דפי המקור נפרדת.'
});

Object.assign(phoneHebrew,{
  'Manual promotion is not a permanent pin. The existing automatic policy may return to healthy Neon after its five-minute safety window.':'הקידום הידני אינו בחירה קבועה. המדיניות האוטומטית הקיימת עשויה לחזור ל-Neon התקין לאחר חלון הבטיחות בן חמש הדקות.',
  'Cloud report unavailable':'דוח הענן אינו זמין',
  'The full report is unavailable. Refresh Cloud Manager to verify the current database and synchronization before taking another action.':'הדוח המלא אינו זמין. יש לרענן את ניהול הענן כדי לוודא את מסד הנתונים הנוכחי ואת הסנכרון לפני פעולה נוספת.'
});

Object.assign(phoneHebrew,{
  'Backup copy format':'פורמט עותק הגיבוי',
  'Last verified archive readback':'קריאה חוזרת מאומתת אחרונה בארכיון',
  'Copied Supabase commit version (UTC)':'גרסת השמירה ב-Supabase שהועתקה (UTC)',
  'Source backup monitor time':'מועד המעקב אחר גיבוי המקור',
  'The Supabase commit version identifies the copied archive. The monitor time is not the source database capture time.':'גרסת השמירה ב-Supabase מזהה את הארכיון שהועתק. מועד המעקב אינו מועד לכידת מסד נתוני המקור.',
  'A verified secondary archive confirms copy and readback integrity, not current backup freshness or writer eligibility.':'ארכיון משני מאומת מוכיח את תקינות ההעתקה והקריאה החוזרת, אך אינו מוכיח שהגיבוי עדכני או שהספק כשיר לכתיבה.',
  'The version shown is from the previous verified copy, not proof of the latest attempt.':'הגרסה המוצגת שייכת לעותק הקודם שאומת, ואינה הוכחה לתקינות הניסיון האחרון.',
  'Candidate namespace unconfirmed':'מרחב מסד הנתונים המועמד לא אומת',
  'Candidate host unconfirmed':'כתובת החיבור של מסד הבדיקה לא אומתה'
});

Object.assign(phoneHebrew,{
  'Read-only shadow':'עותק צל לקריאה בלבד',
  'Verified historical checkpoint':'נקודת סנכרון היסטורית מאומתת',
  'Writer not qualified':'הכותב לא הוכשר',
  'Emergency queue durability is not verified; operations are not acknowledged as durably queued.':'עמידות תור החירום לא אומתה; פעולות אינן מקבלות אישור שנשמרו בתור עמיד.'
});

Object.assign(phoneHebrew,{
  'Latest archive attempt reason':'סיבת ניסיון הארכיון האחרון',
  'Older source':'ארכיון המקור ישן יותר',
  'Source conflict':'התנגשות בארכיון המקור',
  'Source changed':'ארכיון המקור השתנה',
  'Integrity unconfirmed':'התקינות לא אומתה',
  'Fence unconfirmed':'מחסום הכתיבה לא אומת',
  'Missing source':'חסר מקור מאומת',
  'Provider unavailable':'הספק אינו זמין',
  'Part unconfirmed':'חלק הארכיון לא אומת',
  'Publication unconfirmed':'פרסום הארכיון לא אומת',
  'Archive parts':'חלקי ארכיון',
  'Archive copy requests':'בקשות העתקת ארכיון',
  'Encoded archive ciphertext bytes':'בתי ארכיון מוצפן מקודד',
  'Deduplicated copy':'עותק ללא כפילות',
  'Archive copy counters describe this verified copy, not billed provider usage.':'מוני העתקת הארכיון מתארים את העותק שאומת, ולא את השימוש המחויב אצל הספק.',
  'The archive copy counters also refer to the previous verified attempt, not the failed attempt.':'גם מוני העתקת הארכיון מתייחסים לניסיון הקודם שאומת, ולא לניסיון שנכשל.'
});
Object.assign(phoneHebrew,{'Cloud authorization unavailable. Live playback and connection status only.':'הרשאת הענן אינה זמינה. רק ניגון חי ומצב חיבור זמינים.'});

Object.assign(phoneHebrew,{
  'Free plan catalog or subscription unconfirmed':'קטלוג החבילות או המנוי החינמי לא אומתו',
  'Organization read access':'הגדרת קריאה בארגון',
  'Organization write access':'הגדרת כתיבה בארגון',
  'Organization management':'אופן ניהול הארגון',
  'Allowed':'מותר',
  'Direct':'ישיר',
  'External':'חיצוני',
  'Organization access settings are metadata, not verified runtime access.':'הגדרות הגישה בארגון הן מטא-נתונים, ולא הרשאות שנבדקו בפועל.',
  'Plan catalog metadata':'מטא-נתוני קטלוג חבילות',
  'Current subscription metadata':'מטא-נתוני המנוי הנוכחי',
  'Free subscription evidence':'ראיות למנוי חינמי',
  'Billing verification detail':'פרטי אימות חיוב',
  'Billing endpoint unconfirmed':'שירות נתוני החיוב לא אומת',
  'Billing catalog shape':'מבנה קטלוג החבילות לא אומת',
  'Billing subscription plan':'חבילת המנוי לא תואמת',
  'Billing subscription overages':'חריגות בתשלום לא אומתו כמושבתות',
  'Billing subscription timeline':'תקופת החיוב לא תואמת',
  'Billing catalog identity':'זיהוי החבילה בקטלוג לא אומת',
  'Billing catalog price':'לא אומת מחיר אפס',
  'Billing catalog quota':'מכסות החבילה לא אומתו',
  'Billing verified':'נתוני החיוב אומתו',
  'Billing cycle evidence':'ראיות לתקופת חיוב',
  'Explicit agreement':'תקופת החיוב תואמת',
  'Not applicable':'לא רלוונטי לחבילה ללא חיוב',
  'One unspecified':'תקופת חיוב אחת לא צוינה',
  'Invalid billing cycle':'תקופת החיוב אינה תקינה',
  'Conflicting billing cycles':'תקופות חיוב סותרות',
  'Database identity metadata':'מטא-נתוני זיהוי מסד הנתונים',
  'Existing group metadata':'מטא-נתוני הקבוצה הקיימת',
  'Group inventory metadata':'מטא-נתוני רשימת הקבוצות',
  'Account group count':'מספר הקבוצות בחשבון',
  'Account location count':'מספר האזורים בחשבון',
  'Billing cycle group count':'קבוצות המדווחות בתקופת החיוב',
  'Billing cycle location count':'אזורים המדווחים בתקופת החיוב',
  'Verified inventory groups':'קבוצות במלאי המאומת',
  'Verified inventory locations':'אזורים במלאי המאומת',
  'Existing database configuration':'תצורת מסד הנתונים הקיים',
  'Candidate configuration':'תצורת מסד הבדיקה',
  'Size limit format':'פורמט מגבלת הגודל',
  'Size limit verification':'אימות מגבלת הגודל',
  'Database attachment setting':'הגדרת חיבור מסדי נתונים',
  'Read block setting':'הגדרת חסימת קריאה',
  'Write block setting':'הגדרת חסימת כתיבה',
  'Delete protection setting':'הגנת מחיקה',
  'Existing database configuration is read-only evidence, not the configuration of a new test database.':'תצורת המסד הקיים היא ראיה לקריאה בלבד, ולא תצורת מסד בדיקה חדש.',
  'Numeric bytes':'בתים (ערך מספרי)',
  'Units':'יחידות',
  'Within':'בתוך המגבלה',
  'Exceeds':'חורג מהמגבלה',
  'Absent':'חסר',
  'True':'כן',
  'False':'לא',
  'Billing group count compatibility':'התאמה למספר הקבוצות בחיוב',
  'Billing location count compatibility':'התאמה למספר האזורים בחיוב',
  'Selected group name agreement':'התאמה לשם הקבוצה שנבחרה',
  'Selected group identity agreement':'התאמה לזהות הקבוצה שנבחרה',
  'Selected group region agreement':'התאמה לאזורי הקבוצה שנבחרה',
  'Database group membership agreement':'התאמת שיוך מסדי הנתונים לקבוצות',
  'Selected group locations':'אזורים בקבוצה הנבחרת',
  'Group verification detail':'פרטי אימות הקבוצה',
  'Group endpoint unconfirmed':'לא ניתן לאמת את שירות הקבוצה',
  'Database metadata invalid':'מטא-נתוני מסד הנתונים אינם תקינים',
  'Database identity mismatch':'זיהוי מסד הנתונים אינו תואם',
  'Group name mismatch':'שם הקבוצה אינו תואם',
  'Group uuid invalid':'מזהה הקבוצה אינו תקין',
  'Group locations invalid':'אזורי הקבוצה אינם תקינים',
  'Selected group multi location':'בקבוצה הנבחרת יש יותר מאזור אחד',
  'Group usage count invalid':'ספירת השימוש בקבוצות אינה תקינה',
  'Group plan quota exceeded':'חריגה ממכסת הקבוצות בחבילה',
  'Group inventory unconfirmed':'לא ניתן לאמת את רשימת הקבוצות',
  'Group inventory ambiguous':'רשימת הקבוצות אינה חד-משמעית',
  'Group inventory usage mismatch':'רשימת הקבוצות אינה תואמת לנתוני השימוש',
  'Group verified':'הקבוצה אומתה',

  'Matching catalog and subscription evidence does not reserve quota or authorize production writes.':'התאמה בין הקטלוג למנוי אינה שומרת מכסה ואינה מאשרת כתיבה בייצור.'
});
function phoneT(value){
  if(phoneLocale!=='he'||typeof value!=='string')return value;
  if(Object.hasOwn(phoneHebrew,value))return phoneHebrew[value];
  const patterns=[
    [/^(\d+) sessions combined$/,m=>m[1]+' האזנות משולבות'],
    [/^(\d+) days with music$/,m=>m[1]+' ימים עם מוזיקה'],
    [/^(\d+) active days? · (.+) average$/,m=>m[1]+' ימי פעילות · '+m[2]+' בממוצע'],
    [/^No listening recorded in the last (\d+) days of this period\.$/,m=>'לא תועדו האזנות ב-'+m[1]+' הימים האחרונים בתקופה זו.'],
    [/^(\d+) results?$/,m=>m[1]+' תוצאות'],
    [/^(\d+) items?$/,m=>m[1]+' פריטים'],
    [/^(\d+) of (\d+) saved events$/,m=>m[1]+' מתוך '+m[2]+' אירועים שמורים'],
    [/^Updated (.+)$/,m=>'עודכן '+m[1]],
    [/^Windows snapshot: (.+)$/,m=>'תמונת מצב Windows: '+m[1]],
    [/^Now · (.+)$/,m=>'עכשיו · '+m[1]],
    [/^Starting (.+)$/,m=>'מנגן את '+m[1]],
    [/^(\d+) selected$/,m=>m[1]+' נבחרו'],
    [/^(\d+) tracks shown$/,m=>m[1]+' שירים מוצגים'],
    [/^(\d+) saved events?$/,m=>m[1]+' אירועים שמורים'],
    [/^Step (\d+) of (\d+)$/,m=>'שלב '+m[1]+' מתוך '+m[2]],
    [/^Track ends in (.+)$/,m=>'השיר מסתיים בעוד '+m[1]],
    [/^Starts in (.+)$/,m=>'מתחיל בעוד '+m[1]],
    [/^In (\d+) min$/,m=>'בעוד '+m[1]+' דקות'],
    [/^Search failed: (.+)$/,m=>'החיפוש נכשל: '+m[1]],
    [/^No results for “(.+)”\. Try different words\.$/,m=>'אין תוצאות עבור “'+m[1]+'”. נסו מילים אחרות.'],
    [/^Apply (.+)$/,m=>'החלה: '+m[1]]
  ];
  for(const [pattern,render] of patterns){const match=value.match(pattern);if(match)return render(match);}
  return value;
}
document.documentElement.lang=phoneLocale;
document.documentElement.dir=phoneLocale==='he'?'rtl':'ltr';
const phoneLocaleAttrs=['aria-label','title','placeholder'];
const phoneLocaleStatic=[];
if(phoneLocale==='he'){
  // Capture only the authored DOM before the app starts rendering user content.
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){const n=walker.currentNode;if(n.parentElement.closest('script,style,svg,textarea'))continue;const v=n.nodeValue,t=v.trim();if(t&&phoneT(t)!==t)phoneLocaleStatic.push([n,v]);}
  for(const el of document.body.querySelectorAll('[aria-label],[title],[placeholder]'))for(const a of phoneLocaleAttrs){
    const v=el.getAttribute(a);if(v&&phoneT(v)!==v)phoneLocaleStatic.push([el,v,a]);
  }
}
function phoneLocaleText(node){
  const v=node.nodeValue;if(!v)return;
  const t=v.trim();if(!t)return;const translated=phoneT(t);
  if(translated!==t)node.nodeValue=v.replace(t,translated);
}
function phoneLocaleStart(){
  for(const id of ['setupLanguage','phoneLanguage']){
    const select=document.getElementById(id);select.value=phoneLocale;
    select.onchange=()=>{try{localStorage.setItem('phone_language',select.value);}catch{select.value=phoneLocale;return;}location.reload();};
  }
  if(phoneLocale!=='he')return;
  for(const [node,v,a] of phoneLocaleStatic){
    if(!node.isConnected)continue;
    if(a){if(node.getAttribute(a)===v)node.setAttribute(a,phoneT(v));}
    else if(node.nodeValue===v)phoneLocaleText(node);
  }
  // Dynamic UI-only labels. Never traverse track lists, calendar event titles,
  // device names, browser tab titles, user search input, or raw reports.
  const labels='#status,#playingIndicator,#likeLbl,#repeatLbl,#boostLbl,#sleepLbl,#wakeTitle,#wakeText,#codeMsg,#settingsHeading,#settingsBreadcrumb,#settingsPcStatus,#settingsPcNote,#settingsRole,#closeSettings,#settingsGroups,#settingsEmpty,#libLayout,#selectBtn,#editBtn,#selCount,#queueEta,#browseKind,#browsePlayLabel,#browseStatus,#browseMeta,#searchMsg,#libMsg,#calendarSyncStatus,#calendarAll,#calendarStatDaysLabel,#calendarHeroLabel,#calendarViewLabel,#calendarCount,#calendarStatus,#calendarPushStatus,#chromeProfileStatus,#blockNote,#healthNote,#saveGo,#saveError,#volMaxLbl,#studioLabel,#studioApply,#studioNote,#relayHealthStatus,#activityStatus,#systemUpdateState,#systemStatus,#systemViewTitle,#pcOnline,#pcStatusText,#pcWindowsState,#pcChromeState,#dashSummary,#dashUpdated,#searchResultCount,#libCount,#onboardStep,#onboardHeading,#onboardNext,#listeningStatus,#listeningMetrics,#listeningDaily,#expandedState,.insight-feature-label,.insight-story-head,.insight-story-tile small,.insight-subhead,.insight-empty,.insight-group-tag,#listeningTracks > p,#listeningArtists > p,#listeningHistory > p,.browse-empty,.cal-state,.cal-now-line,.cal-timeline-rail,.settings-group h3,.settings-section-copy';
  const update=node=>{
    if(node.nodeType===Node.TEXT_NODE){
      if(node.parentElement?.closest(labels))phoneLocaleText(node);
      return;
    }
    if(node.nodeType!==Node.ELEMENT_NODE)return;
    if(node.matches(labels)||node.closest(labels)){
      const w=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
      while(w.nextNode())phoneLocaleText(w.currentNode);
    }else for(const el of node.querySelectorAll(labels)){
      const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      while(w.nextNode())phoneLocaleText(w.currentNode);
    }
    for(const el of [node,...node.querySelectorAll('button[aria-label],button[title]')])if(el.tagName==='BUTTON')for(const a of ['aria-label','title']){
      const v=el.getAttribute(a);if(v&&phoneT(v)!==v)el.setAttribute(a,phoneT(v));
    }
  };
  update(document.body);
  new MutationObserver(records=>{
    for(const r of records){
      if(r.type==='characterData')update(r.target);
      else if(r.type==='attributes'){const el=r.target;if(el.tagName==='BUTTON'){const v=el.getAttribute(r.attributeName);if(v&&phoneT(v)!==v)el.setAttribute(r.attributeName,phoneT(v));}}
      else for(const n of r.addedNodes)update(n);
    }
  }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-label','title']});
}

// END phone localization

Object.assign(phoneHebrew,{"Watched documents":"מסמכים במעקב","Enable phone notifications":"הפעלת התראות בטלפון","Watch document":"מעקב אחר מסמך","Stop watching document":"הפסקת מעקב אחר מסמך","Clear all watches":"מחיקת כל המעקבים","A watched document has changed.":"מסמך במעקב השתנה.","Document subscriptions saved on your PC.":"המעקבים נשמרו במחשב."});

Object.assign(phoneHebrew,{"Background notification preferences":"העדפות התראות ברקע","Calendar reminders":"תזכורות יומן","Document changes":"שינויים במסמכים","A watched document was saved":"מסמך במעקב נשמר","A calendar reminder was sent":"נשלחה תזכורת יומן","Unread":"לא נקרא","No alerts yet.":"אין התראות עדיין.","Preferences apply to all owner phones. Enable browser notifications in Calendar. Background delivery is best-effort; private details stay off the lock screen.":"ההעדפות חלות על כל טלפוני המנהל. יש להפעיל התראות דפדפן ביומן. מסירה ברקע אינה מובטחת ופרטים פרטיים מוסתרים ממסך הנעילה."});

Object.assign(phoneHebrew,{"Edit Word copy":"עריכת עותק Word","Word editing studio":"עריכת מסמך Word","Saved document text":"טקסט המסמך השמור","Find and replace first match":"חיפוש והחלפת המופע הראשון","Append paragraph":"הוספת פסקה","Format first matching text":"עיצוב המופע הראשון","Append table":"הוספת טבלה","Edit operation":"פעולת עריכה","Exact text to find":"טקסט מדויק לחיפוש","New text":"טקסט חדש","Keep formatting":"שמירת עיצוב","Bold":"מודגש","Italic":"נטוי","Underline":"קו תחתון","Normal":"רגיל","Font size":"גודל גופן","Formatting":"עיצוב","Table rows":"שורות בטבלה","Table columns":"עמודות בטבלה","Add edit":"הוספת עריכה","Undo":"ביטול פעולה","Redo":"ביצוע מחדש","Save edited copy":"שמירת עותק ערוך","Edit a new copy. The original and unsaved PC changes will not be modified.":"עריכת עותק חדש. המסמך המקורי ושינויים שלא נשמרו במחשב לא ישתנו.","Edited Word copy saved.":"עותק Word ערוך נשמר.","pending edits":"עריכות ממתינות","Saving through Microsoft Word…":"שומר באמצעות Microsoft Word…","Discard this editing session?":"לבטל את פעולת העריכה?","Saving was already requested. Closing will not cancel it.":"השמירה כבר התבקשה. הסגירה לא תבטל אותה.","Save a new edited Word copy on the PC? The original will remain unchanged.":"לשמור עותק Word ערוך חדש במחשב? המסמך המקורי יישאר ללא שינוי."});
