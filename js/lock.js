(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const CONFIG_KEY = 'financeTracker.passcode.v1', IDLE_KEY = 'financeTracker.lockIdleMinutes';
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  function utf8(value) { if (window.TextEncoder) return Array.from(new TextEncoder().encode(String(value))); const encoded = unescape(encodeURIComponent(String(value))); return Array.from(encoded, function (c) { return c.charCodeAt(0); }); }
  function sha256(value) {
    const bytes = utf8(value), bitLength = bytes.length * 8; bytes.push(0x80); while (bytes.length % 64 !== 56) bytes.push(0);
    const high = Math.floor(bitLength / 0x100000000), low = bitLength >>> 0;
    [high >>> 24,high >>> 16,high >>> 8,high,low >>> 24,low >>> 16,low >>> 8,low].forEach(function (n) { bytes.push(n & 255); });
    let h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    function rotr(x,n) { return (x >>> n) | (x << (32-n)); }
    for (let offset=0; offset<bytes.length; offset+=64) {
      const w = new Array(64);
      for(let i=0;i<16;i++){const p=offset+i*4;w[i]=((bytes[p]<<24)|(bytes[p+1]<<16)|(bytes[p+2]<<8)|bytes[p+3])>>>0;}
      for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2],s0=rotr(x,7)^rotr(x,18)^(x>>>3),s1=rotr(y,17)^rotr(y,19)^(y>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;}
      let [a,b,c,d,e,f,g,hh]=h;
      for(let i=0;i<64;i++){const s1=rotr(e,6)^rotr(e,11)^rotr(e,25),ch=(e&f)^(~e&g),t1=(hh+s1+ch+K[i]+w[i])>>>0,s0=rotr(a,2)^rotr(a,13)^rotr(a,22),maj=(a&b)^(a&c)^(b&c),t2=(s0+maj)>>>0;hh=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
      h=h.map(function(v,i){return (v+[a,b,c,d,e,f,g,hh][i])>>>0;});
    }
    return h.map(function (n) { return ('00000000'+n.toString(16)).slice(-8); }).join('');
  }
  function hashPasscode(passcode, salt, iterations) { let hash=sha256(String(salt)+':'+String(passcode)); const rounds=Math.max(1,Math.min(10000,Number(iterations)||120)); for(let i=1;i<rounds;i++) hash=sha256(String(salt)+':'+hash); return hash; }
  function loadConfig() { try { const value=JSON.parse(localStorage.getItem(CONFIG_KEY)||'null'); return value&&typeof value.hash==='string'&&typeof value.salt==='string'?value:null; } catch (_) { return null; } }
  function saveConfig(value) { try { localStorage.setItem(CONFIG_KEY,JSON.stringify(value)); return true; } catch (_) { throw new Error('Passcode storage is unavailable.'); } }
  function randomSalt() { const bytes=new Uint8Array(16); try { if(window.crypto&&window.crypto.getRandomValues) window.crypto.getRandomValues(bytes); else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256); } catch (_) { for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256); } return Array.from(bytes,function(x){return ('0'+x.toString(16)).slice(-2);}).join(''); }
  function verify(passcode) { const config=loadConfig(); return !!(config&&String(passcode).length>=4&&hashPasscode(passcode,config.salt,config.iterations)===config.hash); }
  function setPasscode(passcode) { passcode=String(passcode==null?'':passcode); if(passcode.length<4)throw new Error('Passcode must be at least 4 characters.'); const salt=randomSalt(),iterations=120; saveConfig({salt:salt,iterations:iterations,hash:hashPasscode(passcode,salt,iterations)}); updateLockButton(); resetIdle(); return true; }
  function requireCurrent(passcode) { if(!loadConfig()||!verify(passcode))throw new Error('Current passcode is incorrect.'); }
  function changePasscode(current,next) { requireCurrent(current); setPasscode(next); return true; }
  function removePasscode(current) { requireCurrent(current); try{localStorage.removeItem(CONFIG_KEY);}catch(_){throw new Error('Passcode storage is unavailable.');} clearTimeout(idleTimer); document.body.classList.remove('is-locked'); updateLockButton(); return true; }
  let idleTimer=null, gateResolve=null, gatePromise=null, idleMinutes=5;
  try { const saved=Number(localStorage.getItem(IDLE_KEY)); if([0,1,5,10,30].indexOf(saved)>=0)idleMinutes=saved; } catch (_) {}
  function updateLockButton() { const configured=!!loadConfig(),button=document.getElementById('lock-button'),change=document.getElementById('passcode-change-button'),remove=document.getElementById('passcode-remove-button'),timeout=document.getElementById('lock-timeout'); if(button){button.hidden=false;button.textContent=configured?'Lock':'Set passcode';button.setAttribute('aria-label',configured?'Lock Finance Tracker':'Set a passcode');} if(change)change.hidden=!configured;if(remove)remove.hidden=!configured;if(timeout){timeout.hidden=!configured;timeout.value=String(idleMinutes);} }
  function createScreen() {
    let screen=document.getElementById('lock-screen'); if(screen)return screen;
    screen=document.createElement('section'); screen.id='lock-screen'; screen.className='lock-screen'; screen.setAttribute('aria-labelledby','lock-title'); screen.innerHTML='<div class="panel lock-panel"><h1 id="lock-title">Finance Tracker is locked</h1><p>This passcode is a privacy screen. It does not encrypt your data.</p><form id="unlock-form"><label for="unlock-passcode">Passcode</label><input id="unlock-passcode" type="password" autocomplete="current-password" required><p id="unlock-error" role="alert" aria-live="polite"></p><button class="button primary" type="submit">Unlock</button></form><button class="button secondary" id="forgot-passcode" type="button">Forgot passcode? Erase all data</button></div>'; document.body.appendChild(screen);
    screen.querySelector('#unlock-form').addEventListener('submit',function(event){event.preventDefault();const input=screen.querySelector('#unlock-passcode');if(verify(input.value)){unlock();input.value='';}else{screen.querySelector('#unlock-error').textContent='Incorrect passcode.';input.select();}});
    screen.querySelector('#forgot-passcode').addEventListener('click',async function(){if(!window.confirm('Erase all Finance Tracker data and reload? This cannot be undone.'))return;try{await FT.Storage.eraseEverything();window.location.reload();}catch(error){screen.querySelector('#unlock-error').textContent=error.message||'Could not erase data.';}});
    return screen;
  }
  function lock() { if(!loadConfig())return false; clearTimeout(idleTimer); createScreen(); document.body.classList.add('is-locked'); const field=document.getElementById('unlock-passcode'); if(field){field.value='';document.getElementById('unlock-error').textContent='';setTimeout(function(){field.focus();},0);} if(!gatePromise)gatePromise=new Promise(function(resolve){gateResolve=resolve;}); return true; }
  function unlock() { document.body.classList.remove('is-locked'); clearTimeout(idleTimer); if(gateResolve){gateResolve(true);gateResolve=null;} gatePromise=null; resetIdle(); }
  function resetIdle() { clearTimeout(idleTimer); if(!loadConfig()||!idleMinutes||document.body.classList.contains('is-locked'))return; idleTimer=setTimeout(lock,idleMinutes*60*1000); }
  ['pointerdown','keydown','mousemove','touchstart','scroll'].forEach(function(type){document.addEventListener(type,resetIdle,{passive:true});});
  function setIdleTimeout(minutes) { minutes=Number(minutes); if([0,1,5,10,30].indexOf(minutes)<0)throw new Error('Choose never, 1, 5, 10 or 30 minutes.'); idleMinutes=minutes;try{localStorage.setItem(IDLE_KEY,String(minutes));}catch(_){} resetIdle();return idleMinutes; }
  function gate() { if(!loadConfig())return Promise.resolve(true); lock(); gatePromise=gatePromise||new Promise(function(resolve){gateResolve=resolve;}); return gatePromise; }
  function configure(mode) {
    if(!FT.ui||typeof FT.ui.openForm!=='function')return Promise.reject(new Error('Form UI is unavailable.'));
    const has=!!loadConfig();
    if(mode==='remove')return FT.ui.openForm({title:'Remove passcode',submitLabel:'Remove passcode',fields:[{name:'current',label:'Current passcode',type:'password',required:true}],onSubmit:function(values){removePasscode(values.current);}});
    return FT.ui.openForm({title:has?'Change passcode':'Set passcode',submitLabel:has?'Change passcode':'Set passcode',fields:(has?[{name:'current',label:'Current passcode',type:'password',required:true}]:[]).concat([{name:'next',label:has?'New passcode':'Passcode',type:'password',required:true,hint:'At least 4 characters'},{name:'confirm',label:'Confirm passcode',type:'password',required:true}]),onSubmit:function(values){if(values.next!==values.confirm)throw new Error('Passcodes do not match.');if(has)changePasscode(values.current,values.next);else setPasscode(values.next);}});
  }
  document.addEventListener('DOMContentLoaded',updateLockButton); const button=document.getElementById('lock-button'); if(button)button.addEventListener('click',function(){if(loadConfig())lock();else configure();});
  const changeButton=document.getElementById('passcode-change-button'),removeButton=document.getElementById('passcode-remove-button'); if(changeButton)changeButton.addEventListener('click',function(){configure();}); if(removeButton)removeButton.addEventListener('click',function(){configure('remove');});
  const timeoutSelect=document.getElementById('lock-timeout'); if(timeoutSelect)timeoutSelect.addEventListener('change',function(){setIdleTimeout(timeoutSelect.value);});
  FT.Lock={sha256:sha256,hashPasscode:hashPasscode,hasPasscode:function(){return !!loadConfig();},setPasscode:setPasscode,verify:verify,changePasscode:changePasscode,removePasscode:removePasscode,lock:lock,unlock:unlock,gate:gate,setIdleTimeout:setIdleTimeout,getIdleTimeout:function(){return idleMinutes;},configure:configure};
  updateLockButton(); if(loadConfig())lock();
}());
