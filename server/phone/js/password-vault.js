/* ---------- local password recovery vault (no plaintext on the relay) ---------- */
Object.assign(phoneHebrew,{
  'PC_CODE, DATABASE_URL and VAPID_PRIVATE_JWK stay unavailable from the phone. For enrolled Companion and extension passwords, use Passwords & Recovery.':'PC_CODE, DATABASE_URL ו־VAPID_PRIVATE_JWK אינם זמינים מהטלפון. לסיסמאות Companion ותוסף רשומות יש להשתמש בסיסמאות ושחזור.',
  'Passwords & Recovery':'סיסמאות ושחזור','Windows Companion password':'סיסמת Windows Companion','Browser extension password':'סיסמת תוסף הדפדפן',
  'Manage encrypted copies and recovery codes':'ניהול עותקים מוצפנים וקודי שחזור',
  'Unlock and authorize password storage locally on your PC first. Each operation on this phone requires its own recovery code. The code is never stored on this phone.':'יש לפתוח את הנעילה ולאשר שמירת סיסמה באופן מקומי במחשב. כל פעולה בטלפון מחייבת את קוד השחזור שלה. הקוד אינו נשמר בטלפון.',
  'Existing password hashes cannot be decrypted. No code yet? Recover locally and explicitly enable storage on the PC.':'לא ניתן לפענח גיבובים של סיסמאות קיימות. אין לך קוד עדיין? יש לשחזר מקומית ולאשר שמירה במחשב.',
  'Recovery code from this PC (required for each action)':'קוד שחזור מהמחשב (נדרש לכל פעולה)',
  'Reveal password':'הצגת סיסמה','Hide password':'הסתרת סיסמה','Copy password':'העתקת סיסמה',
  'Change password':'שינוי סיסמה','Recover password':'שחזור סיסמה','Disable password storage':'ביטול שמירת סיסמה',
  'Enable storage on PC':'הפעלת שמירה במחשב','Recovery help':'עזרה בשחזור','Refresh availability':'רענון זמינות',
  'Checking availability…':'בודק זמינות…','Encrypted copy available':'עותק מוצפן זמין','No recoverable copy or recovery code enrolled':'אין עותק בר־שחזור או קוד רשום',
  'PC unavailable. Try refreshing after connecting.':'המחשב אינו זמין. יש לרענן לאחר התחברות.',
  'A guarded owner connection is required.':'נדרש חיבור מאובטח של מנהל.',
  'Revealed for 30 seconds only.':'הסיסמה תוסתר לאחר 30 שניות.',
  'Passwords must match, use at least 6 characters and at most 1024 UTF-8 bytes.':'הסיסמאות חייבות להיות זהות, לכלול לפחות 6 תווים ועד 1024 בתים ב-UTF-8.',
  'Extension passwords must match, use at least 8 characters and at most 1024 UTF-8 bytes.':'סיסמאות התוסף חייבות להיות זהות, לכלול לפחות 8 תווים ועד 1024 בתים ב-UTF-8.',
  'Enter the 43-character recovery code shown on the PC.':'יש להזין את קוד השחזור בן 43 התווים מהמחשב.',
  'Password operation was not confirmed. Check the PC before retrying.':'פעולת הסיסמה לא אושרה. יש לבדוק במחשב לפני ניסיון חוזר.',
  'Password changed.':'הסיסמה שונתה.','Password reset.':'הסיסמה אופסה.','Password storage disabled.':'שמירת הסיסמה בוטלה.',
  'Clipboard may retain the copied password after the screen is hidden. Copy now?':'הלוח עשוי לשמור את הסיסמה גם לאחר הסתרת המסך. להעתיק עכשיו?',
  'Password copied.':'הסיסמה הועתקה.','Clipboard not available.':'הלוח אינו זמין.',
  'Disable the encrypted copy and revoke its recovery code?':'לבטל את העותק המוצפן ולבטל את קוד השחזור?',
  'Use Forgot password? on the PC. Authenticate your current Windows account, set a new password, then unlock settings and enable encrypted recovery storage.':'יש לבחור ״שכחת סיסמה?״ במחשב, להזדהות בחשבון Windows הנוכחי, להגדיר סיסמה חדשה, לפתוח את ההגדרות ולהפעיל שחזור מוצפן.',
  'Open the Chrome extension settings on the PC. Unlock with your extension password and enable encrypted recovery storage. Existing hashes cannot be revealed.':'יש לפתוח את הגדרות תוסף Chrome במחשב, לפתוח נעילה בסיסמת התוסף ולהפעיל שחזור מוצפן. לא ניתן לחשוף גיבובים קיימים.',
  'New password':'סיסמה חדשה','Confirm new password':'אימות סיסמה חדשה',
  'Working…':'מתבצעת פעולה…'
});
const passwordTargets=['companion','extension'],passwordUiPanels=new Map(),passwordVaultPending=new Map();
const passwordUtf8=new TextEncoder(),passwordText=new TextDecoder('utf-8',{fatal:true}),passwordContext='ytmr-password-v1';
let passwordUiEpoch=0,passwordUiIdentity='',passwordUiActive=false;
function passwordUiAllowed(){
  return window.isSecureContext===true&&!!crypto.subtle&&!!getToken()&&!!getCode()&&!getDevice()&&ws?.readyState===1&&ws.phoneAuthed===true&&ws.directGuarded===true&&!phonePaused;
}
function passwordVaultId(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');}
function passwordVaultEncode(b){return btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function passwordVaultDecode(s,max){
  if(typeof s!=='string'||!s.length||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))throw Error('Invalid password envelope');
  const b=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  if(b.length>max||passwordVaultEncode(b)!==s)throw Error('Invalid password envelope');return b;
}
async function passwordVaultKeys(code,target){
  if(!passwordTargets.includes(target))throw Error('Invalid target');
  const b=passwordVaultDecode(code,32);if(b.length!==32)throw Error('Invalid recovery code');
  try{
    const material=await crypto.subtle.importKey('raw',b,'HKDF',false,['deriveKey']);
    const make=kind=>crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:new Uint8Array(32),info:passwordUtf8.encode(passwordContext+'/'+target+'/'+kind)},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    return {auth:await make('auth'),vault:await make('vault')};
  } finally{b.fill(0);}
}
function passwordVaultAAD(target,operation,challenge,direction){return passwordUtf8.encode(JSON.stringify([passwordContext,target,operation,challenge,direction]));}
function passwordCopyAAD(target){return passwordUtf8.encode(passwordContext+'/'+target+'/copy');}
async function passwordVaultEncrypt(key,plain,aad){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  try{return {iv:passwordVaultEncode(iv),data:passwordVaultEncode(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},key,plain))};}
  finally{plain.fill(0);}
}
async function passwordVaultDecrypt(key,iv64,data64,aad,limit){
  const iv=passwordVaultDecode(iv64,12),data=passwordVaultDecode(data64,limit);
  if(iv.length!==12||data.length<16)throw Error('Invalid envelope');
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},key,data));
}
function passwordVaultRequest(target,fields){
  if(!passwordUiAllowed())return Promise.reject(Error('Connection unavailable'));
  const sock=ws,identity=commandIdentity(),request=passwordVaultId();
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{passwordVaultPending.delete(request);reject(Error('Timeout'));},18000);
    passwordVaultPending.set(request,{sock,identity,target,timer,resolve,reject});
    try{sock.send(JSON.stringify({type:'password_vault_request',request,target,...fields}));}
    catch{clearTimeout(timer);passwordVaultPending.delete(request);reject(Error('Connection unavailable'));}
  });
}
function passwordVaultReceive(m,sock){
  const p=passwordVaultPending.get(m.request);
  if(!p||sock!==p.sock||ws!==sock||p.identity!==commandIdentity()||m.target!==p.target||!passwordUiAllowed())return;
  passwordVaultPending.delete(m.request);clearTimeout(p.timer);
  if(m.error)p.reject(Error('Operation rejected'));else p.resolve(m);
}
async function passwordStatus(target){const m=await passwordVaultRequest(target,{action:'status'});return {connected:m.connected===true,available:m.connected===true&&m.available===true};}
async function passwordAction(target,operation,{recoveryCode,newPassword='',confirm=''},stillActive=()=>true){
  if(!passwordTargets.includes(target)||!['reveal','change','recover','disable'].includes(operation)||!passwordUiAllowed()||!stillActive())throw Error('Rejected operation');
  if(['change','recover'].includes(operation)&&(newPassword!==confirm||newPassword.length<(target==="extension"?8:6)||passwordUtf8.encode(newPassword).length>1024))throw Error('Invalid password');
  const sock=ws,identity=commandIdentity();
  const check=()=>{if(ws!==sock||identity!==commandIdentity()||!passwordUiAllowed()||!stillActive())throw Error('Cancelled');};
  const keys=await passwordVaultKeys(recoveryCode,target);recoveryCode='';confirm='';
  check();const first=await passwordVaultRequest(target,{action:'challenge',operation});check();
  const challenge=first.challenge;if(passwordVaultDecode(challenge,32).length!==32)throw Error('Invalid challenge');
  let payload={};
  if(operation==='change'||operation==='recover'){
    const copy=await passwordVaultEncrypt(keys.vault,passwordUtf8.encode(newPassword),passwordCopyAAD(target));
    payload={password:newPassword,copyIv:copy.iv,copyData:copy.data};newPassword='';
  }
  const envelope=await passwordVaultEncrypt(keys.auth,passwordUtf8.encode(JSON.stringify(payload)),passwordVaultAAD(target,operation,challenge,'request'));payload={};
  check();const reply=await passwordVaultRequest(target,{action:'execute',operation,challenge,...envelope});check();
  if(reply.challenge!==challenge)throw Error('Invalid challenge');
  const plain=await passwordVaultDecrypt(keys.auth,reply.iv,reply.data,passwordVaultAAD(target,operation,challenge,'response'),6144);
  try{
    const result=JSON.parse(passwordText.decode(plain));check();
    if(operation==='reveal'){
      const copy=await passwordVaultDecrypt(keys.vault,result.copyIv,result.copyData,passwordCopyAAD(target),1040);
      try{check();return {password:passwordText.decode(copy)};}finally{copy.fill(0);}
    }
    if(result.ok!==true)throw Error('Not confirmed');return {ok:true};
  } finally{plain.fill(0);}
}
function passwordUiHide(kind){
  passwordUiEpoch++;
  for(const [id,p] of passwordVaultPending){clearTimeout(p.timer);p.reject(Error('Cancelled'));passwordVaultPending.delete(id);}
  for(const [target,p] of passwordUiPanels){clearTimeout(p.timer);p.timer=null;p.busy=false;p.revealedUntil=0;
    p.code.value=p.next.value=p.confirm.value=p.value.value='';p.value.hidden=true;p.hide.hidden=true;p.copy.hidden=true;passwordUiButtons(p);}
}
function passwordUiButtons(p){
  const enabled=passwordUiAllowed()&&passwordUiActive&&p.connected&&p.available&&![...passwordUiPanels.values()].some(x=>x.busy);
  for(const b of [p.reveal,p.change,p.recover,p.disable])b.disabled=!enabled;
  p.refresh.disabled=!passwordUiAllowed()||[...passwordUiPanels.values()].some(x=>x.busy);
}
function passwordUiBuild(){
  const area=$('passwordsSec');if(area.querySelector('.password-section'))return;
  const el=(tag,text='',className='')=>{const n=document.createElement(tag);n.className=className;n.textContent=phoneT(text);return n;};
  area.append(el('p','Unlock and authorize password storage locally on your PC first. Each operation on this phone requires its own recovery code. The code is never stored on this phone.','settings-intro'));
  area.append(el('p','Existing password hashes cannot be decrypted. No code yet? Recover locally and explicitly enable storage on the PC.','small'));
  for(const target of passwordTargets){
    const p={connected:false,available:false,busy:false,timer:null,revealedUntil:0};passwordUiPanels.set(target,p);
    const card=el('section','','relay-health-card password-section');card.id='passwordPanel-'+target;const prefix='password-'+target+'-';
    card.append(el('h3',target==='companion'?'Windows Companion password':'Browser extension password'));
    p.status=el('p','Checking availability…','small');p.status.id=prefix+'status';p.status.setAttribute('role','status');card.append(p.status);
    const field=(id,label,max,readonly=false)=>{const lab=el('label',label,'lbl'),input=document.createElement('input');input.type='password';input.id=prefix+id;input.maxLength=max;input.autocomplete='off';input.spellcheck=false;input.autocapitalize='off';input.readOnly=readonly;lab.htmlFor=input.id;card.append(lab,input);return input;};
    p.code=field('passphrase','Recovery code from this PC (required for each action)',43);
    p.value=document.createElement('input');p.value.id=prefix+'value';p.value.type='text';p.value.readOnly=true;p.value.hidden=true;p.value.autocomplete='off';p.value.spellcheck=false;p.value.setAttribute('aria-label',phoneT('Reveal password'));card.append(p.value);
    const buttons=el('div','','ops-actions'),button=(id,title,fn,box=buttons)=>{const b=el('button',title,'secondary');b.type='button';b.id=prefix+id;b.onclick=fn;box.append(b);return b;};
    p.reveal=button('reveal','Reveal password',()=>passwordUiRun(target,'reveal'));
    p.hide=button('hide','Hide password',()=>passwordUiHide(target));p.hide.hidden=true;
    p.copy=button('copy','Copy password',async()=>{if(!passwordUiAllowed()||!passwordUiActive||p.value.hidden||Date.now()>=p.revealedUntil){passwordUiHide(target);return;}if(!confirm(phoneT('Clipboard may retain the copied password after the screen is hidden. Copy now?')))return;if(p.value.hidden||Date.now()>=p.revealedUntil)return;try{await navigator.clipboard.writeText(p.value.value);toast('Password copied.');}catch{toast('Clipboard not available.');}});p.copy.hidden=true;
    card.append(buttons);p.next=field('new','New password',1024);p.confirm=field('confirm','Confirm new password',1024);
    const actions=el('div','','ops-actions');p.change=button('change','Change password',()=>passwordUiRun(target,'change'),actions);
    p.recover=button('recover','Recover password',()=>passwordUiRun(target,'recover'),actions);
    p.disable=button('optout','Disable password storage',()=>{if(confirm(phoneT('Disable the encrypted copy and revoke its recovery code?')))passwordUiRun(target,'disable');},actions);
    const help=()=>{p.status.textContent=phoneT(target==='companion'?'Use Forgot password? on the PC. Authenticate your current Windows account, set a new password, then unlock settings and enable encrypted recovery storage.':'Open the Chrome extension settings on the PC. Unlock with your extension password and enable encrypted recovery storage. Existing hashes cannot be revealed.');};
    button('optin','Enable storage on PC',help,actions);
    button('help','Recovery help',help,actions);
    p.refresh=button('refresh','Refresh availability',()=>passwordUiRefresh(target),actions);
    card.append(actions);area.append(card);passwordUiButtons(p);
  }
}
async function passwordUiRefresh(target){
  const p=passwordUiPanels.get(target);if(!p)return;
  const epoch=passwordUiEpoch;const active=()=>passwordUiActive&&epoch===passwordUiEpoch&&passwordUiAllowed();
  p.connected=p.available=false;p.status.textContent=phoneT('Checking availability…');passwordUiButtons(p);
  if(!active()){p.status.textContent=phoneT('A guarded owner connection is required.');return;}
  try{
    const status=await passwordStatus(target);if(!active())return;Object.assign(p,status);
    p.status.textContent=phoneT(!status.connected?'PC unavailable. Try refreshing after connecting.':status.available?'Encrypted copy available':'No recoverable copy or recovery code enrolled');
  }catch{if(active())p.status.textContent=phoneT('PC unavailable. Try refreshing after connecting.');}
  finally{passwordUiButtons(p);}
}
function passwordUiOpen(){
  passwordUiHide();passwordUiBuild();passwordUiActive=true;passwordUiIdentity=commandIdentity();
  for(const target of passwordTargets)passwordUiRefresh(target);
}
async function passwordUiRun(target,operation){
  const p=passwordUiPanels.get(target);
  if(!p||!passwordUiAllowed()||!passwordUiActive||!p.connected||!p.available||[...passwordUiPanels.values()].some(x=>x.busy))return;
  const recoveryCode=p.code.value.trim(),newPassword=p.next.value,confirmation=p.confirm.value;p.code.value=p.next.value=p.confirm.value='';
  if(!/^[A-Za-z0-9_-]{43}$/.test(recoveryCode)){p.status.textContent=phoneT('Enter the 43-character recovery code shown on the PC.');return;}
  if(['change','recover'].includes(operation)&&(newPassword!==confirmation||newPassword.length<(target==="extension"?8:6)||passwordUtf8.encode(newPassword).length>1024)){p.status.textContent=phoneT(target==='extension'?'Extension passwords must match, use at least 8 characters and at most 1024 UTF-8 bytes.':'Passwords must match, use at least 6 characters and at most 1024 UTF-8 bytes.');return;}
  passwordUiHide();p.busy=true;for(const panel of passwordUiPanels.values())passwordUiButtons(panel);p.status.textContent=phoneT('Working…');const epoch=passwordUiEpoch,identity=commandIdentity();
  const active=()=>passwordUiActive&&epoch===passwordUiEpoch&&identity===commandIdentity()&&passwordUiAllowed()&&document.visibilityState==='visible';
  try{
    const result=await passwordAction(target,operation,{recoveryCode,newPassword,confirm:confirmation},active);if(!active())return;
    if(operation==='reveal'){
      p.value.value=result.password;result.password='';p.value.hidden=p.hide.hidden=p.copy.hidden=false;
      p.revealedUntil=Date.now()+30000;p.status.textContent=phoneT('Revealed for 30 seconds only.');
      p.timer=setTimeout(()=>{passwordUiHide(target);if(passwordUiActive)p.status.textContent=phoneT('Encrypted copy available');},30000);
    }else{
      if(operation==='disable')p.available=false;
      p.status.textContent=phoneT(operation==='disable'?'Password storage disabled.':operation==='recover'?'Password reset.':'Password changed.');
    }
  }catch{if(active())p.status.textContent=phoneT('Password operation was not confirmed. Check the PC before retrying.');}
  finally{if(epoch===passwordUiEpoch){p.busy=false;for(const panel of passwordUiPanels.values())passwordUiButtons(panel);}}
}
function passwordUiLeave(){
  passwordUiActive=false;passwordUiIdentity='';passwordUiHide();
  for(const p of passwordUiPanels.values()){p.connected=p.available=false;passwordUiButtons(p);}
}
$('settings').addEventListener('close',passwordUiLeave);
document.addEventListener('visibilitychange',()=>{if(document.hidden)passwordUiHide();});
window.addEventListener('pagehide',passwordUiLeave);
window.addEventListener('offline',passwordUiLeave);
setInterval(()=>{if(passwordUiActive&&(!passwordUiAllowed()||passwordUiIdentity!==commandIdentity()))passwordUiLeave();else for(const [target,p] of passwordUiPanels)if(p.revealedUntil&&Date.now()>=p.revealedUntil)passwordUiHide(target);},500);
