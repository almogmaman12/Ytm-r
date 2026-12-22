/* ---------- local password recovery vault (no plaintext on the relay) ---------- */
Object.assign(phoneHebrew,{
  'PC_CODE, DATABASE_URL and VAPID_PRIVATE_JWK stay unavailable from the phone. For enrolled Companion and extension passwords, use Passwords & Recovery.':'PC_CODE, DATABASE_URL ו־VAPID_PRIVATE_JWK אינם זמינים מהטלפון. לסיסמאות Companion ותוסף רשומות יש להשתמש בסיסמאות ושחזור.',
  'Passwords & Recovery':'סיסמאות ושחזור','Windows Companion password':'סיסמת Windows Companion','Browser extension password':'סיסמת תוסף הדפדפן',
  'Manage passkeys and encrypted password copies':'ניהול Passkeys ועותקים מוצפנים של סיסמאות',
  'Set up recovery from Forgot password? on the PC, then enter its pairing code here and create a passkey on your phone. Confirm enrollment on the PC.':'התחל שחזור דרך ״שכחת סיסמה?״ במחשב, הזן כאן את קוד הצימוד וצור Passkey בטלפון. אשר את הרישום במחשב.',
  'Existing password hashes cannot be decrypted. Once paired, you can reset a forgotten password from your owner phone. Every password action requires passkey verification.':'לא ניתן לפענח גיבובי סיסמאות קיימות. לאחר הצימוד ניתן לאפס סיסמה שנשכחה דרך טלפון המנהל. כל פעולת סיסמה דורשת אימות Passkey.',
  'Pairing code from the PC (or saved recovery code if needed)':'קוד צימוד מהמחשב (או קוד שחזור שמור במידת הצורך)',
  'Pair phone with passkey':'צימוד הטלפון באמצעות Passkey',
  'Save an encrypted copy of the new password for later viewing (optional)':'שמירת עותק מוצפן של הסיסמה החדשה להצגה עתידית (לא חובה)',
  'Reveal password':'הצגת סיסמה','Hide password':'הסתרת סיסמה','Copy password':'העתקת סיסמה',
  'Change password':'שינוי סיסמה','Recover password':'איפוס סיסמה שנשכחה','Disable recovery and storage':'ביטול שחזור ושמירה',
  'Recovery help':'עזרה בשחזור','Refresh availability':'רענון זמינות',
  'Checking availability…':'בודק זמינות…','Passkey enrolled · encrypted copy available':'Passkey רשום · עותק מוצפן זמין',
  'Passkey enrolled · no encrypted copy':'Passkey רשום · אין עותק מוצפן',
  'Waiting for pairing code from the PC':'ממתין לקוד צימוד מהמחשב',
  'Not enrolled. Start recovery setup on the PC.':'לא רשום. התחל הגדרת שחזור במחשב.',
  'PC unavailable. Try refreshing after connecting.':'המחשב אינו זמין. יש לרענן לאחר התחברות.',
  'A guarded owner connection is required.':'נדרש חיבור מאובטח של מנהל.',
  'Passkeys are unavailable in this browser. Use a supported secure phone browser.':'Passkeys אינם זמינים בדפדפן זה. יש להשתמש בדפדפן מאובטח שתומך בהם.',
  'Revealed for 30 seconds only.':'הסיסמה תוסתר לאחר 30 שניות.',
  'Passwords must match, use at least 6 characters and at most 1024 UTF-8 bytes.':'הסיסמאות חייבות להיות זהות, לכלול לפחות 6 תווים ועד 1024 בתים ב-UTF-8.',
  'Extension passwords must match, use at least 8 characters and at most 1024 UTF-8 bytes.':'סיסמאות התוסף חייבות להיות זהות, לכלול לפחות 8 תווים ועד 1024 בתים ב-UTF-8.',
  'Enter the 43-character pairing code shown on the PC.':'יש להזין את קוד הצימוד בן 43 התווים שמוצג במחשב.',
  'This phone has no matching local recovery keys. Enter the saved pairing code or pair again locally.':'לטלפון זה אין מפתחות שחזור מתאימים. הזן קוד צימוד שמור או בצע צימוד מקומי מחדש.',
  'Password operation was not confirmed. Check the PC before retrying.':'פעולת הסיסמה לא אושרה. יש לבדוק במחשב לפני ניסיון חוזר.',
  'Passkey verification was cancelled or failed. No password change was requested.':'אימות Passkey בוטל או נכשל. לא התבקשה פעולת שינוי סיסמה.',
  'Phone pairing approved. You can now reset your password.':'צימוד הטלפון אושר. כעת ניתן לאפס את הסיסמה.',
  'Phone pairing approved, but local key storage failed. Keep your pairing code securely or pair again.':'צימוד הטלפון אושר, אך שמירת המפתחות המקומית נכשלה. שמור את קוד הצימוד בצורה מאובטחת או בצע צימוד מחדש.',
  'Verify your passkey on the phone, then confirm the pairing locally on the PC.':'אמת את ה־Passkey בטלפון, ולאחר מכן אשר את הצימוד באופן מקומי במחשב.',
  'Confirm locally on the PC. Verify that this fingerprint matches:':'אשר באופן מקומי במחשב. ודא שטביעת האצבע הבאה תואמת:',
  'Cannot safely store pairing keys on this phone. Allow local storage and try again.':'לא ניתן לשמור מפתחות צימוד בבטחה בטלפון זה. אפשר אחסון מקומי ונסה שוב.',
  'Password changed.':'הסיסמה שונתה.','Password reset.':'הסיסמה אופסה.','Recovery and storage disabled.':'השחזור ושמירת הסיסמה בוטלו.',
  'Clipboard may retain the copied password after the screen is hidden. Copy now?':'הלוח עשוי לשמור את הסיסמה גם לאחר הסתרת המסך. להעתיק עכשיו?',
  'Password copied.':'הסיסמה הועתקה.','Clipboard not available.':'הלוח אינו זמין.',
  'Disable recovery, remove the encrypted copy and revoke the paired passkey?':'לבטל את השחזור, להסיר את העותק המוצפן ולבטל את ה־Passkey המקושר?',
  'Open Forgot password? on the PC to start local pairing. The pairing code and approval are required even with owner access.':'פתח ״שכחת סיסמה?״ במחשב כדי להתחיל צימוד מקומי. הקוד והאישור המקומי נדרשים גם בחיבור מנהל.',
  'Open the extension options on the PC and choose Forgot password? to start local pairing.':'פתח את הגדרות התוסף במחשב ובחר ״שכחת סיסמה?״ כדי להתחיל צימוד מקומי.',
  'New password':'סיסמה חדשה','Confirm new password':'אימות סיסמה חדשה','Working…':'מתבצעת פעולה…','Stop waiting':'הפסק להמתין','Check the PC for the final result before retrying.':'בדוק במחשב את התוצאה הסופית לפני ניסיון חוזר.'
});
const passwordTargets=['companion','extension'],passwordUiPanels=new Map(),passwordVaultPending=new Map();
const passwordUtf8=new TextEncoder(),passwordText=new TextDecoder('utf-8',{fatal:true}),passwordContext='ytmr-password-v1';
let passwordUiEpoch=0,passwordUiIdentity='',passwordUiActive=false,passwordAuthenticator=null;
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
    const timer=setTimeout(()=>{passwordVaultPending.delete(request);reject(Error('Timeout'));},fields.operation==='enroll'&&fields.action==='execute'?125000:18000);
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
function passwordPasskeyAvailable(){return window.isSecureContext===true&&typeof PublicKeyCredential==='function'&&!!navigator.credentials?.create&&!!navigator.credentials?.get;}
function passwordPairingScope(identity,target){
  if(!passwordTargets.includes(target)||!identity)throw Error('Invalid scope');
  return crypto.subtle.digest('SHA-256',passwordUtf8.encode(JSON.stringify(['ytmr-phone-pairing-v1',location.origin,identity,target]))).then(passwordVaultEncode);
}
function passwordPairingDb(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('ytmr-owner-passkeys',2);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('pairings'))req.result.createObjectStore('pairings');if(!req.result.objectStoreNames.contains('candidates'))req.result.createObjectStore('candidates');};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Storage blocked'));
  });
}
async function passwordPairingRecord(identity,target,mode,value){
  const scope=await passwordPairingScope(identity,target),db=await passwordPairingDb();
  try{return await new Promise((resolve,reject)=>{
    const candidate=['stage','candidate','retainCandidate','deleteCandidate'].includes(mode);
    const tx=db.transaction(candidate?'candidates':['delete','put'].includes(mode)?['pairings','candidates']:'pairings','readwrite');
    const store=tx.objectStore(candidate?'candidates':'pairings');
    let req;
    if(mode==='stage'){
      // One finite candidate per owner/target and no overwrite of the active
      // record. Credentials that never made it to a PC are never usable.
      req=store.put({...value,expires:Date.now()+86400000},scope);
    }else if(mode==='candidate')req=store.get(scope);
    else if(mode==='get')req=store.get(scope);
    else if(mode==='put'){
      const pending=tx.objectStore('candidates'),current=pending.get(scope);
      req=current;current.onsuccess=()=>{store.put(value,scope);if(current.result?.credentialId===value.credentialId)pending.delete(scope);};
    }
    else if(mode==='delete'){req=store.delete(scope);tx.objectStore('candidates').delete(scope);}
    else if(mode==='retainCandidate'){
      req=store.get(scope);req.onsuccess=()=>{if(req.result?.credentialId!==value){tx.abort();return;}store.put({...req.result,submitted:true},scope);};
    }else if(mode==='deleteCandidate'){
      // Don't delete another tab's candidate if it has been replaced.
      req=store.get(scope);req.onsuccess=()=>{if(req.result?.credentialId===value)store.delete(scope);};
    }else throw Error('Invalid storage action');
    if(candidate){
      const cursor=store.openCursor();
      cursor.onsuccess=()=>{const c=cursor.result;if(c){if(c.value.submitted!==true&&(!Number.isFinite(c.value.expires)||c.value.expires<=Date.now()))c.delete();c.continue();}};
    }
    tx.oncomplete=()=>resolve(mode==='candidate'&&(!req.result||(req.result.submitted!==true&&req.result.expires<=Date.now()))?null:req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Storage aborted'));
  });}finally{db.close();}
}
function passwordStoredKeys(record,credentialId){
  if(!record||record.credentialId!==credentialId||![record.auth,record.vault].every(k=>k instanceof CryptoKey&&k.type==='secret'&&!k.extractable&&k.algorithm.name==='AES-GCM'&&k.algorithm.length===256&&k.usages.includes('encrypt')&&k.usages.includes('decrypt')))return null;
  return {auth:record.auth,vault:record.vault};
}
function passwordPasskeyId(id){
  const bytes=passwordVaultDecode(id,1024);if(!bytes.length)throw Error('Invalid passkey ID');return bytes;
}
async function passwordAuthenticatorCall(type,options,check){
  const ctrl=new AbortController();
  if(passwordAuthenticator)throw Error('Passkey already in progress');
  passwordAuthenticator=ctrl;
  try{
    let credential;
    try{credential=await navigator.credentials[type]({...options,signal:ctrl.signal});}
    catch{throw Error('Passkey verification failed');}
    // Some mobile credential pickers temporarily background the PWA. Never
    // send an operation until it is visible again; close/leave still aborts.
    for(let i=0;i<100&&document.hidden&&!ctrl.signal.aborted;i++)await new Promise(r=>setTimeout(r,50));
    check();
    if(ctrl.signal.aborted||document.hidden||!credential||credential.type!=='public-key')throw Error('Passkey verification failed');
    return credential;
  }finally{if(passwordAuthenticator===ctrl)passwordAuthenticator=null;}
}
async function passwordAssertion(credentialId,challenge,origin,check){
  const id=passwordPasskeyId(credentialId);
  const credential=await passwordAuthenticatorCall('get',{publicKey:{
    challenge,rpId:new URL(origin).hostname,allowCredentials:[{type:'public-key',id}],
    timeout:60000,userVerification:'required'
  }},check);
  const r=credential.response,actualId=passwordVaultEncode(credential.rawId);
  if(actualId!==credentialId||!r?.authenticatorData||!r.clientDataJSON||!r.signature)throw Error('Invalid passkey response');
  const client=JSON.parse(passwordText.decode(new Uint8Array(r.clientDataJSON)));
  const data=new Uint8Array(r.authenticatorData);
  if(client.type!=='webauthn.get'||client.challenge!==passwordVaultEncode(challenge)||client.origin!==origin||client.crossOrigin===true||data.length<37||(data[32]&5)!==5)throw Error('Invalid passkey verification');
  return {credentialId,authenticatorData:passwordVaultEncode(data),clientDataJSON:passwordVaultEncode(r.clientDataJSON),signature:passwordVaultEncode(r.signature)};
}
async function passwordCreatePasskey(target,challenge,origin,check){
  const credential=await passwordAuthenticatorCall('create',{publicKey:{
    challenge,rp:{id:new URL(origin).hostname,name:'YTM Remote'},
    user:{id:crypto.getRandomValues(new Uint8Array(32)),name:'ytmr-'+target+'-'+passwordVaultId(),displayName:target==='companion'?'YTM Windows Companion':'YTM Browser extension'},
    pubKeyCredParams:[{type:'public-key',alg:-7}],
    authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'preferred',userVerification:'required'},
    attestation:'none',timeout:60000
  }},check);
  const r=credential.response,credentialId=passwordVaultEncode(credential.rawId);
  passwordPasskeyId(credentialId);
  const key=r?.getPublicKey?.();
  if(!key||r.getPublicKeyAlgorithm?.()!==-7)throw Error('Unsupported passkey');
  // Ensure the public key is importable P-256, not just arbitrary DER.
  await crypto.subtle.importKey('spki',key,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const assertion=await passwordAssertion(credentialId,challenge,origin,check);
  return {credentialId,publicKey:passwordVaultEncode(key),assertion};
}
async function passwordStatus(target){const m=await passwordVaultRequest(target,{action:'status'});return {connected:m.connected===true,available:m.connected===true&&m.available===true,enrolled:m.connected===true&&m.enrolled===true,pairing:m.connected===true&&m.pairing===true};}
async function passwordAction(target,operation,{recoveryCode='',newPassword='',confirm='',saveCopy=false,onFingerprint=()=>{}}={},stillActive=()=>true){
  if(!passwordTargets.includes(target)||!['enroll','reveal','change','recover','disable'].includes(operation)||!passwordUiAllowed()||!stillActive()||!passwordPasskeyAvailable())throw Error('Rejected operation');
  if(['change','recover'].includes(operation)&&(newPassword!==confirm||newPassword.length<(target==="extension"?8:6)||passwordUtf8.encode(newPassword).length>1024))throw Error('Invalid password');
  const sock=ws,identity=commandIdentity();
  const check=()=>{if(ws!==sock||identity!==commandIdentity()||!passwordUiAllowed()||!stillActive())throw Error('Cancelled');};
  if(operation==='enroll'&&!recoveryCode)throw Error('Pairing code required');
  let keys=recoveryCode?await passwordVaultKeys(recoveryCode,target):null;recoveryCode='';confirm='';
  check();const first=await passwordVaultRequest(target,{action:'challenge',operation});check();
  const challenge=first.challenge,challengeBytes=passwordVaultDecode(challenge,32);
  if(challengeBytes.length!==32||first.origin!==location.origin)throw Error('Invalid challenge origin');
  let credentialId=first.credentialId;
  if(operation!=='enroll'){
    passwordPasskeyId(credentialId);
    if(!keys)keys=passwordStoredKeys(await passwordPairingRecord(identity,target,'get').catch(()=>null),credentialId)||passwordStoredKeys(await passwordPairingRecord(identity,target,'candidate').catch(()=>null),credentialId);
    if(!keys)throw Error('Local recovery keys unavailable');
  }
  check();let payload;
  if(operation==='enroll'){
    payload=await passwordCreatePasskey(target,challengeBytes,first.origin,check);
    credentialId=payload.credentialId;
  }else{
    payload={assertion:await passwordAssertion(credentialId,challengeBytes,first.origin,check)};
    if(operation==='change'||operation==='recover'){
      const copy=saveCopy===true?await passwordVaultEncrypt(keys.vault,passwordUtf8.encode(newPassword),passwordCopyAAD(target)):{iv:'',data:''};
      Object.assign(payload,{password:newPassword,copyIv:copy.iv,copyData:copy.data});newPassword='';
    }
  }
  check();
  let staged=false,requested=false;
  try{
    if(operation==='enroll'){
      const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',passwordVaultDecode(payload.publicKey,256))),v=>v.toString(16).padStart(2,'0')).join('').slice(0,16).toUpperCase();
      check();
      // Stage only nonextractable derived keys before local approval to prevent
      // permanent lockout if the response disappears after local commit. This
      // candidate can be used solely with a matching PC-pinned credential ID and
      // a fresh passkey assertion. Unsubmitted candidates expire; one
      // uncertain submitted candidate per owner/target is kept until resolved.
      try{await passwordPairingRecord(identity,target,'stage',{credentialId,auth:keys.auth,vault:keys.vault});staged=true;}catch{throw Error('Pairing key storage unavailable');}
      check();onFingerprint(fingerprint);
    }
    const envelope=await passwordVaultEncrypt(keys.auth,passwordUtf8.encode(JSON.stringify(payload)),passwordVaultAAD(target,operation,challenge,'request'));payload={};
    check();
    if(staged){await passwordPairingRecord(identity,target,'retainCandidate',credentialId);check();}
    requested=true;
    const reply=await passwordVaultRequest(target,{action:'execute',operation,challenge,...envelope});check();
    if(reply.challenge!==challenge)throw Error('Invalid challenge');
    const plain=await passwordVaultDecrypt(keys.auth,reply.iv,reply.data,passwordVaultAAD(target,operation,challenge,'response'),6144);
    try{
      const result=JSON.parse(passwordText.decode(plain));check();
      if(operation==='reveal'){
        const copy=await passwordVaultDecrypt(keys.vault,result.copyIv,result.copyData,passwordCopyAAD(target),1040);
        try{check();await passwordPairingRecord(identity,target,'put',{credentialId,auth:keys.auth,vault:keys.vault}).catch(()=>{});check();return {password:passwordText.decode(copy)};}finally{copy.fill(0);}
      }
      if(result.ok!==true)throw Error('Not confirmed');
      if(operation==='disable'){await passwordPairingRecord(identity,target,'delete').catch(()=>{});return {ok:true};}
      // Authenticated success also remembers fallback/recovered keys and promotes
      // a candidate previously committed by the PC without a delivered reply.
      let remembered=true;
      try{await passwordPairingRecord(identity,target,'put',{credentialId,auth:keys.auth,vault:keys.vault});}catch{remembered=false;}
      return {ok:true,remembered};
    } finally{plain.fill(0);}
  }finally{
    if(staged&&!requested)await passwordPairingRecord(identity,target,'deleteCandidate',credentialId).catch(()=>{});
  }
}

function passwordUiHide(kind){
  passwordUiEpoch++;passwordAuthenticator?.abort();
  for(const [id,p] of passwordVaultPending){clearTimeout(p.timer);p.reject(Error('Cancelled'));passwordVaultPending.delete(id);}
  for(const [target,p] of passwordUiPanels){clearTimeout(p.timer);p.timer=null;p.busy=false;p.revealedUntil=0;
    p.code.value=p.next.value=p.confirm.value=p.value.value='';p.saveCopy.checked=false;p.value.hidden=true;p.hide.hidden=true;p.copy.hidden=true;passwordUiButtons(p);}
}
function passwordUiButtons(p){
  const busy=[...passwordUiPanels.values()].some(x=>x.busy),enabled=passwordUiAllowed()&&passwordPasskeyAvailable()&&passwordUiActive&&p.connected&&!busy;
  for(const b of [p.change,p.recover,p.disable])b.disabled=!(enabled&&p.enrolled);
  p.reveal.disabled=!(enabled&&p.enrolled&&p.available);p.enroll.disabled=!(enabled&&p.pairing);
  p.cancel.disabled=!p.busy;p.refresh.disabled=!passwordUiAllowed()||busy;
}
function passwordUiBuild(){
  const area=$('passwordsSec');if(area.querySelector('.password-section'))return;
  const el=(tag,text='',className='')=>{const n=document.createElement(tag);n.className=className;n.textContent=phoneT(text);return n;};
  area.append(el('p','Set up recovery from Forgot password? on the PC, then enter its pairing code here and create a passkey on your phone. Confirm enrollment on the PC.','settings-intro'));
  area.append(el('p','Existing password hashes cannot be decrypted. Once paired, you can reset a forgotten password from your owner phone. Every password action requires passkey verification.','small'));
  for(const target of passwordTargets){
    const p={connected:false,available:false,enrolled:false,pairing:false,busy:false,timer:null,revealedUntil:0};passwordUiPanels.set(target,p);
    const card=el('section','','relay-health-card password-section');card.id='passwordPanel-'+target;const prefix='password-'+target+'-';
    card.append(el('h3',target==='companion'?'Windows Companion password':'Browser extension password'));
    p.status=el('p','Checking availability…','small');p.status.id=prefix+'status';p.status.setAttribute('role','status');card.append(p.status);
    const field=(id,label,max,readonly=false)=>{const lab=el('label',label,'lbl'),input=document.createElement('input');input.type='password';input.id=prefix+id;input.maxLength=max;input.autocomplete='off';input.spellcheck=false;input.autocapitalize='off';input.readOnly=readonly;lab.htmlFor=input.id;card.append(lab,input);return input;};
    p.code=field('passphrase','Pairing code from the PC (or saved recovery code if needed)',43);
    p.value=document.createElement('input');p.value.id=prefix+'value';p.value.type='text';p.value.readOnly=true;p.value.hidden=true;p.value.autocomplete='off';p.value.spellcheck=false;p.value.setAttribute('aria-label',phoneT('Reveal password'));card.append(p.value);
    const buttons=el('div','','ops-actions'),button=(id,title,fn,box=buttons)=>{const b=el('button',title,'secondary');b.type='button';b.id=prefix+id;b.onclick=fn;box.append(b);return b;};
    p.enroll=button('enroll','Pair phone with passkey',()=>passwordUiRun(target,'enroll'));
    p.reveal=button('reveal','Reveal password',()=>passwordUiRun(target,'reveal'));
    p.hide=button('hide','Hide password',()=>passwordUiHide(target));p.hide.hidden=true;
    p.copy=button('copy','Copy password',async()=>{if(!passwordUiAllowed()||!passwordUiActive||p.value.hidden||Date.now()>=p.revealedUntil){passwordUiHide(target);return;}if(!confirm(phoneT('Clipboard may retain the copied password after the screen is hidden. Copy now?')))return;if(p.value.hidden||Date.now()>=p.revealedUntil)return;try{await navigator.clipboard.writeText(p.value.value);toast('Password copied.');}catch{toast('Clipboard not available.');}});p.copy.hidden=true;
    card.append(buttons);p.next=field('new','New password',1024);p.confirm=field('confirm','Confirm new password',1024);
    const copyLabel=el('label','','lbl');p.saveCopy=document.createElement('input');p.saveCopy.id=prefix+'save-copy';p.saveCopy.type='checkbox';copyLabel.append(p.saveCopy,document.createTextNode(' '+phoneT('Save an encrypted copy of the new password for later viewing (optional)')));card.append(copyLabel);
    const actions=el('div','','ops-actions');p.change=button('change','Change password',()=>passwordUiRun(target,'change'),actions);
    p.recover=button('recover','Recover password',()=>passwordUiRun(target,'recover'),actions);
    p.disable=button('optout','Disable recovery and storage',()=>{if(confirm(phoneT('Disable recovery, remove the encrypted copy and revoke the paired passkey?')))passwordUiRun(target,'disable');},actions);
    const help=()=>{p.status.textContent=phoneT(target==='companion'?'Open Forgot password? on the PC to start local pairing. The pairing code and approval are required even with owner access.':'Open the extension options on the PC and choose Forgot password? to start local pairing.');};
    p.cancel=button('cancel','Stop waiting',()=>{passwordUiHide();p.status.textContent=phoneT('Check the PC for the final result before retrying.');},actions);
    button('help','Recovery help',help,actions);
    p.refresh=button('refresh','Refresh availability',()=>passwordUiRefresh(target),actions);
    card.append(actions);area.append(card);passwordUiButtons(p);
  }
}
async function passwordUiRefresh(target){
  const p=passwordUiPanels.get(target);if(!p)return;
  const epoch=passwordUiEpoch;const active=()=>passwordUiActive&&epoch===passwordUiEpoch&&passwordUiAllowed();
  p.connected=p.available=p.enrolled=p.pairing=false;p.status.textContent=phoneT('Checking availability…');passwordUiButtons(p);
  if(!active()){p.status.textContent=phoneT('A guarded owner connection is required.');return;}
  if(!passwordPasskeyAvailable()){p.status.textContent=phoneT('Passkeys are unavailable in this browser. Use a supported secure phone browser.');return;}
  try{
    const status=await passwordStatus(target);if(!active())return;Object.assign(p,status);
    p.status.textContent=phoneT(!status.connected?'PC unavailable. Try refreshing after connecting.':status.pairing?'Waiting for pairing code from the PC':status.enrolled?(status.available?'Passkey enrolled · encrypted copy available':'Passkey enrolled · no encrypted copy'):'Not enrolled. Start recovery setup on the PC.');
  }catch{if(active())p.status.textContent=phoneT('PC unavailable. Try refreshing after connecting.');}
  finally{passwordUiButtons(p);}
}
function passwordUiOpen(){
  passwordUiHide();passwordUiBuild();passwordUiActive=true;passwordUiIdentity=commandIdentity();
  for(const target of passwordTargets)passwordUiRefresh(target);
}
async function passwordUiRun(target,operation){
  const p=passwordUiPanels.get(target);
  if(!p||!passwordUiAllowed()||!passwordPasskeyAvailable()||!passwordUiActive||!p.connected||(operation==='enroll'?!p.pairing:(!p.enrolled||(operation==='reveal'&&!p.available)))||[...passwordUiPanels.values()].some(x=>x.busy))return;
  const recoveryCode=p.code.value.trim(),newPassword=p.next.value,confirmation=p.confirm.value,saveCopy=p.saveCopy.checked;p.code.value=p.next.value=p.confirm.value='';
  if((operation==='enroll'||recoveryCode)&&!/^[A-Za-z0-9_-]{43}$/.test(recoveryCode)){p.status.textContent=phoneT('Enter the 43-character pairing code shown on the PC.');return;}
  if(['change','recover'].includes(operation)&&(newPassword!==confirmation||newPassword.length<(target==="extension"?8:6)||passwordUtf8.encode(newPassword).length>1024)){p.status.textContent=phoneT(target==='extension'?'Extension passwords must match, use at least 8 characters and at most 1024 UTF-8 bytes.':'Passwords must match, use at least 6 characters and at most 1024 UTF-8 bytes.');return;}
  passwordUiHide();p.busy=true;for(const panel of passwordUiPanels.values())passwordUiButtons(panel);p.status.textContent=phoneT(operation==='enroll'?'Verify your passkey on the phone, then confirm the pairing locally on the PC.':'Working…');const epoch=passwordUiEpoch,identity=commandIdentity();
  const active=()=>passwordUiActive&&epoch===passwordUiEpoch&&identity===commandIdentity()&&passwordUiAllowed()&&(!document.hidden||!!passwordAuthenticator);
  try{
    const result=await passwordAction(target,operation,{recoveryCode,newPassword,confirm:confirmation,saveCopy,onFingerprint:fingerprint=>{if(active())p.status.textContent=phoneT('Confirm locally on the PC. Verify that this fingerprint matches:')+' '+fingerprint;}},active);if(!active())return;
    if(operation==='reveal'){
      p.value.value=result.password;result.password='';p.value.hidden=p.hide.hidden=p.copy.hidden=false;
      p.revealedUntil=Date.now()+30000;p.status.textContent=phoneT('Revealed for 30 seconds only.');
      p.timer=setTimeout(()=>{passwordUiHide(target);if(passwordUiActive)p.status.textContent=phoneT('Passkey enrolled · encrypted copy available');},30000);
    }else{
      if(operation==='disable'){p.available=p.enrolled=p.pairing=false;p.status.textContent=phoneT('Recovery and storage disabled.');}
      else if(operation==='enroll'){p.enrolled=true;p.available=p.pairing=false;p.status.textContent=phoneT(result.remembered===false?'Phone pairing approved, but local key storage failed. Keep your pairing code securely or pair again.':'Phone pairing approved. You can now reset your password.');}
      else{p.available=saveCopy;p.status.textContent=phoneT(operation==='recover'?'Password reset.':'Password changed.');}
    }
  }catch(error){if(active())p.status.textContent=phoneT(error.message==='Local recovery keys unavailable'?'This phone has no matching local recovery keys. Enter the saved pairing code or pair again locally.':error.message==='Pairing key storage unavailable'?'Cannot safely store pairing keys on this phone. Allow local storage and try again.':error.message==='Passkey verification failed'?'Passkey verification was cancelled or failed. No password change was requested.':'Password operation was not confirmed. Check the PC before retrying.');}
  finally{if(epoch===passwordUiEpoch){p.busy=false;for(const panel of passwordUiPanels.values())passwordUiButtons(panel);}}
}
function passwordUiLeave(){
  passwordUiActive=false;passwordUiIdentity='';passwordUiHide();
  for(const p of passwordUiPanels.values()){p.connected=p.available=p.enrolled=p.pairing=false;passwordUiButtons(p);}
}
$('settings').addEventListener('close',passwordUiLeave);
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(!passwordAuthenticator)passwordUiHide();else for(const p of passwordUiPanels.values()){p.value.value='';p.value.hidden=p.hide.hidden=p.copy.hidden=true;}}});
window.addEventListener('pagehide',passwordUiLeave);
window.addEventListener('offline',passwordUiLeave);
setInterval(()=>{if(passwordUiActive&&(!passwordUiAllowed()||passwordUiIdentity!==commandIdentity()))passwordUiLeave();else for(const [target,p] of passwordUiPanels)if(p.revealedUntil&&Date.now()>=p.revealedUntil)passwordUiHide(target);},500);
