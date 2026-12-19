(() => {
  "use strict";
  const TABLE="umw_sync_records", EVENTS="umw_sync_events", BUCKET="umw-media";
  const DB_NAME="umow_contestant_database", DB_VERSION=4;
  const EXPECTED_EMAIL="dechavezbryan888@gmail.com", DEVICE_KEY="umow_sync_device_id";
  const META_PREFIX="__umow_sync_seen__";
  let client=null,user=null,db=null,channel=null,started=false,starting=false,flushing=false,remoteApplying=0;
  const pendingKeys=new Set(); let statusNode=null,networkListenersAdded=false;
  function device(){let id=localStorage.getItem(DEVICE_KEY);if(!id){id=crypto.randomUUID?crypto.randomUUID():"dev-"+Date.now()+"-"+Math.random().toString(36).slice(2);localStorage.setItem(DEVICE_KEY,id);}return id;}
  const deviceId=device();
  const nativeSetItem=Storage.prototype.setItem;
  const nativeRemoveItem=Storage.prototype.removeItem;
  Storage.prototype.setItem=function(key,value){
    nativeSetItem.call(this,key,value);
    if(this===localStorage&&!remoteApplying&&String(key).startsWith("umow_")&&key!=="umow_last_open_page"&&key!==DEVICE_KEY&&!String(key).startsWith("umow_sync_")){
      queueLocalStorage(String(key),String(value)).catch(error=>console.warn("UMW sync queue:",error));
    }
  };
  Storage.prototype.removeItem=function(key){
    nativeRemoveItem.call(this,key);
    if(this===localStorage&&!remoteApplying&&String(key).startsWith("umow_")&&key!=="umow_last_open_page"&&key!==DEVICE_KEY&&!String(key).startsWith("umow_sync_")){
      const m=String(key).match(/^umow_season_(\d+)_/);
      queueDelete(m?Number(m[1]):0,"local_storage",String(key)).catch(error=>console.warn("UMW sync queue:",error));
    }
  };
  function status(label,state="offline",detail=""){
    if(!statusNode){statusNode=document.createElement("span");statusNode.id="umowCloudStatus";statusNode.className="umow-cloud-status";document.querySelector(".topbar")?.insertBefore(statusNode,document.querySelector(".season-switcher"));}
    if(statusNode){statusNode.dataset.state=state;statusNode.textContent="● "+label;statusNode.title=detail||label;}
  }
  function openDb(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const d=req.result;
    if(!d.objectStoreNames.contains("contestants")){const s=d.createObjectStore("contestants",{keyPath:"id"});s.createIndex("season","season",{unique:false});}
    if(!d.objectStoreNames.contains("majorAwardPhotos")){const s=d.createObjectStore("majorAwardPhotos",{keyPath:"id"});s.createIndex("season","season",{unique:false});}
    if(!d.objectStoreNames.contains("swimwearPhotos")){const s=d.createObjectStore("swimwearPhotos",{keyPath:"id"});s.createIndex("season","season",{unique:false});}
    if(!d.objectStoreNames.contains("syncOutbox")){const s=d.createObjectStore("syncOutbox",{keyPath:"id"});s.createIndex("createdAt","createdAt",{unique:false});}};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(new Error("Close other UMW tabs and reload to finish the local database upgrade."));});}
  function tx(storeName,mode,action){return new Promise((resolve,reject)=>{if(!db)return reject(new Error("Local database is unavailable."));const t=db.transaction(storeName,mode),s=t.objectStore(storeName);let req;try{req=action(s);}catch(e){t.abort();reject(e);return;}t.oncomplete=()=>resolve(req?.result);t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||new Error("Local transaction aborted."));});}
  function metaKey(s,n,k){return META_PREFIX+s+"|"+n+"|"+k;}
  function seen(s,n,k){return Date.parse(localStorage.getItem(metaKey(s,n,k))||"")||0;}
  function markSeen(s,n,k,t){localStorage.setItem(metaKey(s,n,k),new Date(t).toISOString());}
  function seasonOfLocal(k){const m=String(k).match(/^umow_season_(\d+)_/);return m?Number(m[1]):0;}
  function hash(v){let h=2166136261;for(const ch of String(v)){h^=ch.charCodeAt(0);h=Math.imul(h,16777619);}return(h>>>0).toString(16);}
  const ext=t=>({"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","image/avif":"avif"}[t]||"bin");
  async function blobFromDataUrl(url){return await(await fetch(url)).blob();}
  function blobToDataUrl(blob){return new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result));r.onerror=()=>rej(r.error);r.readAsDataURL(blob);});}
  async function serialize(v,path,ctx){
    if(v instanceof Blob){if(v.size>15*1024*1024)throw new Error("A photo exceeds the 15 MB per-file cloud limit.");const p=ctx.owner+"/sync/"+ctx.season+"/"+hash(ctx.namespace+"|"+ctx.key+"|"+path)+"."+ext(v.type);const {error}=await client.storage.from(BUCKET).upload(p,v,{upsert:true,contentType:v.type||"application/octet-stream",cacheControl:"3600"});if(error)throw error;return{__umw_cloud_photo:true,path:p,contentType:v.type||"application/octet-stream",size:v.size,returnAs:"blob"};}
    if(typeof v==="string"&&v.startsWith("data:image/")){const b=await blobFromDataUrl(v),m=await serialize(b,path,ctx);m.returnAs="dataUrl";return m;}
    if(Array.isArray(v)){const o=[];for(let i=0;i<v.length;i++)o.push(await serialize(v[i],path+"["+i+"]",ctx));return o;}
    if(v&&typeof v==="object"){const o={};for(const[k,x]of Object.entries(v))o[k]=await serialize(x,path+"."+k,ctx);return o;}return v;
  }
  async function deserialize(v){
    if(Array.isArray(v)){const o=[];for(const x of v)o.push(await deserialize(x));return o;}
    if(v&&typeof v==="object"&&v.__umw_cloud_photo&&v.path){const{data,error}=await client.storage.from(BUCKET).download(v.path);if(error)throw error;return v.returnAs==="dataUrl"?await blobToDataUrl(data):data;}
    if(v&&typeof v==="object"){const o={};for(const[k,x]of Object.entries(v))o[k]=await deserialize(x);return o;}return v;
  }
  async function enqueue(item){if(!db||!user)return;const e={id:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),...item,createdAt:Date.now()};await tx("syncOutbox","readwrite",s=>s.put(e));pendingKeys.add(e.season+"|"+e.namespace+"|"+e.record_key);if(navigator.onLine)flush().catch(()=>{});}
  async function queueRecord(season,namespace,key,payload){if(!started||!user)return;await enqueue({operation:"upsert",season:Number(season)||0,namespace,record_key:String(key),payload});}
  async function queueDelete(season,namespace,key){if(!started||!user)return;await enqueue({operation:"delete",season:Number(season)||0,namespace,record_key:String(key),payload:null});}
  async function queueLocalStorage(key,raw){return queueRecord(seasonOfLocal(key),"local_storage",key,{raw});}
  async function flush(){
    if(flushing||!navigator.onLine||!user||!client||!db)return;flushing=true;status("Syncing","syncing","Uploading offline and local changes.");
    try{const rows=(await tx("syncOutbox","readonly",s=>s.getAll()))||[];rows.sort((a,b)=>a.createdAt-b.createdAt);
      for(const r of rows){let result;if(r.operation==="delete"){result=await client.from(TABLE).delete().eq("owner_id",user.id).eq("season",r.season).eq("namespace",r.namespace).eq("record_key",r.record_key);}
        else{const payload=await serialize(r.payload,"root",{owner:user.id,season:r.season,namespace:r.namespace,key:r.record_key});result=await client.from(TABLE).upsert({owner_id:user.id,season:r.season,namespace:r.namespace,record_key:r.record_key,payload,updated_at:new Date(r.createdAt).toISOString(),origin_device:deviceId},{onConflict:"owner_id,season,namespace,record_key"});}
        if(result.error)throw result.error;await tx("syncOutbox","readwrite",s=>s.delete(r.id));}
      pendingKeys.clear();
      const remaining=(await tx("syncOutbox","readonly",s=>s.getAll()))||[];
      for(const item of remaining)pendingKeys.add(item.season+"|"+item.namespace+"|"+item.record_key);
      status("Synced","online","All saved changes are synchronized with Supabase.");
    }catch(e){console.error("UMW cloud sync",e);status("Waiting to sync","offline",e.message||"Cloud connection unavailable.");}
    finally{flushing=false;}
  }
  async function remoteRows(){const all=[];for(let n=0;;n+=500){const{data,error}=await client.from(TABLE).select("season,namespace,record_key,payload,updated_at,origin_device").eq("owner_id",user.id).order("updated_at",{ascending:true}).range(n,n+499);if(error)throw error;all.push(...(data||[]));if(!data||data.length<500)break;}return all;}
  async function applyRow(r,force=false){
    const sig=r.season+"|"+r.namespace+"|"+r.record_key;
    if(pendingKeys.has(sig)||r.origin_device===deviceId)return;
    const stamp=Date.parse(r.updated_at)||Date.now();
    if(stamp<=seen(r.season,r.namespace,r.record_key))return;
    if(r.namespace==="local_storage"){
      if(r.record_key==="umow_last_open_page"){markSeen(r.season,r.namespace,r.record_key,stamp);return;}
      if(typeof r.payload?.raw==="string"){
        const existing=localStorage.getItem(r.record_key);
        if(force&&existing!==null){
          markSeen(r.season,r.namespace,r.record_key,stamp);
          if(existing!==r.payload.raw){
            await enqueue({operation:"upsert",season:r.season,namespace:r.namespace,record_key:r.record_key,payload:{raw:existing}});
          }
          return;
        }
        remoteApplying++;
        try{localStorage.setItem(r.record_key,r.payload.raw);}finally{remoteApplying--;}
      }
    }else if(r.namespace.startsWith("indexeddb_")){
        const name=r.namespace.slice(9);
        if(!["contestants","majorAwardPhotos","swimwearPhotos"].includes(name))return;
        const current=await tx(name,"readonly",store=>store.get(r.record_key));
        if(current){
          const localStamp=Number(current.updatedAt)||Date.parse(current.updatedAt)||0;
          const remoteStamp=Number(r.payload?.updatedAt)||Date.parse(r.payload?.updatedAt)||stamp;
          if((force&&localStamp>=remoteStamp)||(!force&&localStamp>remoteStamp)){
            markSeen(r.season,r.namespace,r.record_key,stamp);
            if(localStamp>remoteStamp){
              await enqueue({operation:"upsert",season:r.season,namespace:r.namespace,record_key:r.record_key,payload:current});
            }
            return;
          }
        }
        const value=await deserialize(r.payload);
        await tx(name,"readwrite",store=>store.put(value));
      }else{
        markSeen(r.season,r.namespace,r.record_key,stamp);
        return;
      }
      markSeen(r.season,r.namespace,r.record_key,stamp);
  }
  async function applyDelete(e){const sig=e.season+"|"+e.namespace+"|"+e.record_key;if(pendingKeys.has(sig)||e.source_device===deviceId)return;const stamp=Date.parse(e.changed_at)||Date.now();if(stamp<=seen(e.season,e.namespace,e.record_key))return;
    if(e.namespace==="local_storage"){
      if(e.record_key==="umow_last_open_page"){markSeen(e.season,e.namespace,e.record_key,stamp);return;}
      remoteApplying++;
      try{localStorage.removeItem(e.record_key);}finally{remoteApplying--;}
    }else if(e.namespace.startsWith("indexeddb_")){
      const name=e.namespace.slice(9);
      if(["contestants","majorAwardPhotos","swimwearPhotos"].includes(name)){
        const current=await tx(name,"readonly",store=>store.get(e.record_key));
        const localStamp=Number(current?.updatedAt)||Date.parse(current?.updatedAt)||0;
        if(current&&localStamp>stamp){
          markSeen(e.season,e.namespace,e.record_key,stamp);
          await enqueue({operation:"upsert",season:e.season,namespace:e.namespace,record_key:e.record_key,payload:current});
          return;
        }
        await tx(name,"readwrite",store=>store.delete(e.record_key));
      }
    }
    markSeen(e.season,e.namespace,e.record_key,stamp);
  }
  async function onEvent(e){try{if(e.source_device===deviceId)return;if(e.operation==="delete")await applyDelete(e);else await applyRow({season:e.season,namespace:e.namespace,record_key:e.record_key,payload:e.payload,updated_at:e.changed_at,origin_device:e.source_device});window.dispatchEvent(new CustomEvent("umow-cloud-record-updated",{detail:e}));}catch(err){console.error(err);status("Sync issue","offline",err.message);}}
  async function subscribe(){if(channel)return;channel=client.channel("umw-sync-"+user.id).on("postgres_changes",{event:"INSERT",schema:"public",table:EVENTS,filter:"owner_id=eq."+user.id},p=>onEvent(p.new)).subscribe(s=>{if(s==="SUBSCRIBED"){status("Live","online","Real-time sync is connected.");flush().catch(()=>{});}else if(["CHANNEL_ERROR","TIMED_OUT","CLOSED"].includes(s))status("Reconnecting","offline","Realtime is reconnecting.");});}
  async function hydrate(){const rows=await remoteRows();for(const r of rows){try{await applyRow(r,true);}catch(e){console.error("UMW restore failed:",r.namespace,r.record_key,e);status("Partial restore","offline","A cloud item could not be downloaded: "+e.message);}}localStorage.setItem("umow_sync_hydrated_v2_"+user.id,new Date().toISOString());return rows.length;}
  async function start(){if(started||starting)return;starting=true;try{if(db){db.close();db=null;}db=await openDb();client=window.UMOWAuth?.client;if(!client){status("Local mode","offline","Sign in to activate cloud sync.");started=true;return;}const{data,error}=await client.auth.getSession();if(error)throw error;user=data.session?.user||null;if(!user||user.email?.toLowerCase()!==EXPECTED_EMAIL){status("Local mode","offline","Sign in with the UMW Director account for cloud sync.");return;}
      const queued=(await tx("syncOutbox","readonly",store=>store.getAll()))||[];
      for(const item of queued)pendingKeys.add(item.season+"|"+item.namespace+"|"+item.record_key);
      started=true;
      if(navigator.onLine){try{const count=await hydrate();status("Connecting","syncing",count+" cloud records checked.");await subscribe();await flush();}catch(e){console.warn("UMW sync deferred:",e);status("Local mode","offline","Local data is available; cloud retry will continue.");}}
      else status("Offline","offline","Changes are queued locally until internet returns.");
      if(!networkListenersAdded){
        networkListenersAdded=true;
        window.addEventListener("online",async()=>{try{await hydrate();await subscribe();await flush();}catch(e){status("Waiting to sync","offline",e.message);}});
        window.addEventListener("offline",()=>status("Offline","offline","Changes remain saved locally."));
        setInterval(()=>{if(navigator.onLine)flush().catch(()=>{});},15000);
      }
    }catch(e){console.error("UMW sync init:",e);status("Local mode","offline",e.message||"Cloud sync unavailable.");started=false;}finally{starting=false;}}
  async function stop(){if(channel&&client)await client.removeChannel(channel);channel=null;started=false;user=null;if(db){db.close();db=null;}}
  window.UMOWCloudSync={start,stop,queueRecord,queueDelete,queueLocalStorage,flush,get deviceId(){return deviceId;},get status(){return statusNode?.dataset.state||"unknown";}};
  window.addEventListener("umow-auth-state",event=>{
    if(event.detail?.user)start().catch(error=>console.warn("UMW sync start:",error));
    else{stop().catch(error=>console.warn("UMW sync stop:",error));status("Local mode","offline","Sign in to activate cloud sync.");}
  });
})();