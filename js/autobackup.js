(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const DB_NAME='financeTracker.autobackup', STORE='handles', HANDLE_KEY='backup-folder', KEEP=7, DEBOUNCE=30000, LIMIT=300000;
  let dbPromise=null, folder=null, debounceTimer=null, lastWrite=0, writing=null, statusValue='off', unsubscribe=null;
  function supported() { return !!(window.showDirectoryPicker && window.indexedDB); }
  function openDb() {
    if(dbPromise)return dbPromise;
    dbPromise=new Promise(function(resolve,reject){const req=window.indexedDB.open(DB_NAME,1);req.onupgradeneeded=function(){if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE);};req.onsuccess=function(){resolve(req.result);};req.onerror=function(){reject(req.error||new Error('Could not open backup folder storage.'));};});
    return dbPromise;
  }
  async function saveHandle(handle) { const db=await openDb(); await new Promise(function(resolve,reject){const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(handle,HANDLE_KEY);tx.oncomplete=resolve;tx.onerror=function(){reject(tx.error||new Error('Could not save backup folder.'));};}); }
  async function loadHandle() { try {const db=await openDb();return await new Promise(function(resolve,reject){const tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(HANDLE_KEY);req.onsuccess=function(){resolve(req.result||null);};req.onerror=function(){reject(req.error);};});}catch(_){return null;} }
  async function permission(handle,request) { if(!handle)return 'prompt';try{const opts={mode:'readwrite'};let result=await handle.queryPermission(opts);if(result==='granted')return result;if(request&&handle.requestPermission)result=await handle.requestPermission(opts);return result||'prompt';}catch(_){return 'prompt';} }
  function setStatus(value) {statusValue=value;}
  function dateStamp(date) { return date.toISOString().slice(0,10); }
  function safeProfile() { return String(FT.Storage.profileId||'default').replace(/[^a-zA-Z0-9_-]/g,'-'); }
  async function prune(handle,profile) {
    const prefix='finance-tracker-'+profile+'-auto-',entries=[];
    for await(const entry of handle.values()) if(entry.kind==='file'&&entry.name.indexOf(prefix)===0&&/^finance-tracker-[a-zA-Z0-9_-]+-auto-\d{4}-\d{2}-\d{2}\.json$/.test(entry.name))entries.push(entry);
    entries.sort(function(a,b){return b.name.localeCompare(a.name);});
    for(const entry of entries.slice(KEEP))await handle.removeEntry(entry.name);
  }
  async function writeNow(force) {
    if(writing)return writing;
    writing=(async function(){
      if(!folder){setStatus('off');return false;}
      const access=await permission(folder,false);if(access!=='granted'){setStatus('prompt');return false;}
      setStatus('ready');
      const now=Date.now();if(!force&&lastWrite&&now-lastWrite<LIMIT){setStatus('waiting');return false;}
      const profile=safeProfile(),fileName='finance-tracker-'+profile+'-auto-'+dateStamp(new Date())+'.json';
      try {const file=await folder.getFileHandle(fileName,{create:true}),stream=await file.createWritable();await stream.write(FT.Storage.backupData());await stream.close();await prune(folder,profile);FT.Storage.markBackup();lastWrite=Date.now();setStatus('ready');return true;}
      catch(error){setStatus('error');throw error;}
    }());
    try{return await writing;}finally{writing=null;}
  }
  async function choose() {
    if(!supported())throw new Error('Automatic folder backups require the File System Access API in a supported browser.');
    const handle=await window.showDirectoryPicker({mode:'readwrite'});folder=handle;await saveHandle(handle);
    const access=await permission(handle,true);setStatus(access==='granted'?'ready':'prompt');if(access==='granted')await writeNow(true);return statusValue;
  }
  async function allowAccess() {folder=folder||await loadHandle();if(!folder){setStatus('off');return statusValue;}const result=await permission(folder,true);setStatus(result==='granted'?'ready':'prompt');if(result==='granted')await writeNow(true);return statusValue;}
  async function disable() {clearTimeout(debounceTimer);debounceTimer=null;folder=null;try{const db=await openDb();await new Promise(function(resolve,reject){const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(HANDLE_KEY);tx.oncomplete=resolve;tx.onerror=function(){reject(tx.error);};});}catch(_){}setStatus('off');return true;}
  function schedule() {if(!folder)return false;clearTimeout(debounceTimer);debounceTimer=setTimeout(function(){writeNow().catch(function(){});},DEBOUNCE);return true;}
  function subscribe() {if(unsubscribe||!FT.Storage||!FT.Storage.subscribe)return;unsubscribe=FT.Storage.subscribe(schedule);}
  async function initialize() {folder=await loadHandle();setStatus(folder?'prompt':'off');subscribe();}
  const api={get supported(){return supported();},get status(){return statusValue;},choose:choose,allowAccess:allowAccess,disable:disable,runNow:function(){return writeNow(true);},schedule:schedule,KEEP:KEEP};
  FT.AutoBackup=api;
  initialize().catch(function(){setStatus('error');});
}());
