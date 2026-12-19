(() => {
  "use strict";
  const TABLE = "umw_sync_records";
  const BUCKET = "umw-media";
  const MIGRATION_KEY = "initial_tablet_migration_v1";
  const EXPECTED_EMAIL = "dechavezbryan888@gmail.com";
  const el = (tag, attrs={}, text="") => {
    const node=document.createElement(tag);
    Object.entries(attrs).forEach(([k,v])=>node.setAttribute(k,v));
    if(text) node.textContent=text;
    return node;
  };
  const launch=el("button",{type:"button",class:"umow-migration-launch",hidden:""},"☁ BACK UP & MIGRATE");
  launch.id="umowMigrationLaunch";
  const overlay=el("div",{class:"umow-migration-overlay",hidden:"","aria-modal":"true",role:"dialog","aria-label":"UMW initial cloud migration"});
  overlay.innerHTML='<div class="umow-migration-card"><div class="umow-auth-eyebrow">TABLET FIRST • ONE-TIME TRANSFER</div><h2>UMW Cloud Migration</h2><p>This will copy your current tablet records into your private UMW Cloud Sync account. Your browser data will remain untouched. Keep this tab open and do not clear browser storage during transfer.</p><div class="umow-migration-counts"><div class="umow-migration-count"><strong id="umowMigContestants">—</strong><span>CONTESTANTS</span></div><div class="umow-migration-count"><strong id="umowMigMajor">—</strong><span>MAJOR AWARD PHOTOS</span></div><div class="umow-migration-count"><strong id="umowMigSwim">—</strong><span>SWIM / FORMAL PHOTOS</span></div><div class="umow-migration-count"><strong id="umowMigKeys">—</strong><span>SEASON SETTINGS</span></div><div class="umow-migration-count"><strong id="umowMigBytes">—</strong><span>PHOTO DATA</span></div><div class="umow-migration-count"><strong id="umowMigSeasons">—</strong><span>SEASONS FOUND</span></div></div><p id="umowMigExplain">First, scan the tablet database. No records are uploaded until you press Start Migration.</p><div class="umow-migration-progress"><span id="umowMigProgress"></span></div><div class="umow-migration-status" id="umowMigStatus" role="status" aria-live="polite">Waiting for secure account check…</div><div class="umow-migration-actions"><button type="button" class="umow-migration-primary" id="umowMigStart">SCAN TABLET DATA</button><button type="button" class="umow-migration-secondary" id="umowMigClose">CLOSE</button></div></div>';
  document.body.append(launch,overlay);
  const $=id=>document.getElementById(id);
  let scan=null,working=false,migrated=false;
  function status(msg,kind=""){ $("umowMigStatus").textContent=msg; $("umowMigStatus").className="umow-migration-status"+(kind?" "+kind:""); }
  function progress(n){$("umowMigProgress").style.width=Math.max(0,Math.min(100,n))+"%";}
  function setCounts(s){
    $("umowMigContestants").textContent=s.stores.contestants.length;
    $("umowMigMajor").textContent=s.stores.majorAwardPhotos.length;
    $("umowMigSwim").textContent=s.stores.swimwearPhotos.length;
    $("umowMigKeys").textContent=s.local.length;
    $("umowMigBytes").textContent=formatBytes(s.photoBytes);
    $("umowMigSeasons").textContent=s.seasons.size?Array.from(s.seasons).sort((a,b)=>a-b).join(", "):"—";
  }
  function formatBytes(n){if(n<1024)return n+" B";if(n<1048576)return (n/1024).toFixed(1)+" KB";return (n/1048576).toFixed(1)+" MB";}
  function openDb(){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open("umow_contestant_database");
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
  }
  async function readAllStores(){
    const db=await openDb();
    try{
      const result={};
      for(const name of ["contestants","majorAwardPhotos","swimwearPhotos"]){
        if(!db.objectStoreNames.contains(name)){result[name]=[];continue;}
        result[name]=await new Promise((resolve,reject)=>{
          const tx=db.transaction(name,"readonly"),req=tx.objectStore(name).getAll();
          req.onsuccess=()=>resolve(req.result||[]);
          req.onerror=()=>reject(req.error);
        });
      }
      return result;
    }finally{db.close();}
  }
  function dataUrlBlob(value){
    const m=value.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
    if(!m)return null;
    const type=m[1]||"application/octet-stream";
    const bytes=m[2]?Uint8Array.from(atob(m[3]),c=>c.charCodeAt(0)):new TextEncoder().encode(decodeURIComponent(m[3]));
    return new Blob([bytes],{type});
  }
  function hash(str){let h=2166136261;for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}return (h>>>0).toString(16);}
  function ext(type){return ({"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","image/avif":"avif"}[type]||"bin");}
  async function scanTablet(){
    const stores=await readAllStores();
    const local=[];
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);
      if(key&&key.startsWith("umow_"))local.push({key,value:localStorage.getItem(key)});
    }
    const seasons=new Set();
    let photoBytes=0;
    for(const [name,rows] of Object.entries(stores)){
      for(const row of rows){
        if(Number.isInteger(Number(row.season))&&Number(row.season)>0)seasons.add(Number(row.season));
        for(const v of Object.values(row))if(v instanceof Blob)photoBytes+=v.size;else if(typeof v==="string"&&v.startsWith("data:image/")){const b=dataUrlBlob(v);if(b)photoBytes+=b.size;}
      }
    }
    for(const item of local){const m=item.key.match(/^umow_season_(\d+)_/);if(m)seasons.add(Number(m[1]));}
    return {stores,local,seasons,photoBytes};
  }
  async function getClient(){
    if(!window.UMOWAuth?.client)throw new Error("Secure login is not ready. Refresh the UMW website and log in again.");
    const {data,error}=await window.UMOWAuth.client.auth.getUser();
    if(error)throw error;
    if(!data.user||data.user.email?.toLowerCase()!==EXPECTED_EMAIL)throw new Error("Please sign in using the authorized UMW Director email.");
    return {client:window.UMOWAuth.client,user:data.user};
  }
  function seasonFor(row){const n=Number(row?.season);return Number.isInteger(n)&&n>=0?n:0;}
  async function uploadPhoto(client,user,blob,pathSeed){
    if(blob.size>15*1024*1024)throw new Error("A photo is larger than the 15 MB cloud upload limit: "+formatBytes(blob.size));
    const path=user.id+"/initial-migration/"+hash(pathSeed)+"."+ext(blob.type);
    const {error}=await client.storage.from(BUCKET).upload(path,blob,{upsert:true,contentType:blob.type||"application/octet-stream",cacheControl:"3600"});
    if(error)throw error;
    return {__umw_cloud_photo:true,path,contentType:blob.type||"application/octet-stream",size:blob.size};
  }
  async function serializeValue(value,client,user,seed){
    if(value instanceof Blob)return uploadPhoto(client,user,value,seed);
    if(typeof value==="string"&&value.startsWith("data:image/")){
      const blob=dataUrlBlob(value);
      if(blob)return uploadPhoto(client,user,blob,seed);
    }
    if(Array.isArray(value)){
      const out=[];for(let i=0;i<value.length;i++)out.push(await serializeValue(value[i],client,user,seed+"["+i+"]"));return out;
    }
    if(value&&typeof value==="object"){
      const out={};for(const [k,v] of Object.entries(value))out[k]=await serializeValue(v,client,user,seed+"."+k);return out;
    }
    return value;
  }
  async function record(client,user,season,namespace,key,payload){
    return {owner_id:user.id,season,namespace,record_key:String(key),payload,updated_at:new Date().toISOString()};
  }
  async function uploadRows(client,rows){
    for(let i=0;i<rows.length;i+=75){
      const {error}=await client.from(TABLE).upsert(rows.slice(i,i+75),{onConflict:"owner_id,season,namespace,record_key"});
      if(error)throw error;
    }
  }
  async function runMigration(){
    if(working)return;
    working=true;$("umowMigStart").disabled=true;$("umowMigClose").disabled=true;
    try{
      const {client,user}=await getClient();
      const {data:existing,error:checkError}=await client.from(TABLE).select("record_key").eq("owner_id",user.id).eq("season",0).eq("namespace","migration_manifest").eq("record_key",MIGRATION_KEY).limit(1);
      if(checkError)throw checkError;
      if(existing?.length)throw new Error("A tablet migration manifest already exists for this account. We will not overwrite it. Contact support before attempting a second migration.");
      if(!scan)scan=await scanTablet();
      const tasks=[];
      for(const [store,rows] of Object.entries(scan.stores)){
        for(const row of rows)tasks.push({season:seasonFor(row),namespace:"indexeddb_"+store,key:row.id??hash(JSON.stringify(row)),value:row,seed:store+"/"+(row.id??tasks.length)});
      }
      for(const item of scan.local){
        const m=item.key.match(/^umow_season_(\d+)_/);
        const season=m?Number(m[1]):0;
        tasks.push({season,namespace:"local_storage",key:item.key,value:{raw:item.value},seed:"local/"+item.key});
      }
      const rows=[];
      let done=0;
      for(const task of tasks){
        const payload=await serializeValue(task.value,client,user,"s"+task.season+"/"+task.namespace+"/"+task.seed);
        rows.push(await record(client,user,task.season,task.namespace,task.key,payload));
        done++;
        progress(tasks.length?Math.round(done/tasks.length*85):85);
        if(done%20===0)status("Uploading records and photos… "+done+" / "+tasks.length);
      }
      await uploadRows(client,rows);
      const manifest={
        version:1,source:"tablet",completedAt:new Date().toISOString(),
        counts:{contestants:scan.stores.contestants.length,majorAwardPhotos:scan.stores.majorAwardPhotos.length,swimwearPhotos:scan.stores.swimwearPhotos.length,localStorageKeys:scan.local.length,totalRecords:rows.length,photoBytes:scan.photoBytes},
        seasons:Array.from(scan.seasons).sort((a,b)=>a-b),
        note:"Initial migration copies local records; source browser data is not modified."
      };
      const manifestRow=await record(client,user,0,"migration_manifest",MIGRATION_KEY,manifest);
      const {error:manifestError}=await client.from(TABLE).upsert(manifestRow,{onConflict:"owner_id,season,namespace,record_key"});
      if(manifestError)throw manifestError;
      progress(100);
      status("Migration complete. "+rows.length+" records copied and "+formatBytes(scan.photoBytes)+" of photo data transferred. Your tablet's local data remains untouched.","success");
      $("umowMigExplain").textContent="Cloud copy created successfully. Do not clear tablet storage yet. Next we will verify the cloud record counts and photo files before connecting the laptop.";
      $("umowMigStart").textContent="MIGRATION COMPLETE";
      $("umowMigStart").disabled=true;
      migrated=true;
    }catch(error){
      status("Migration stopped: "+(error.message||String(error))+". Your original tablet data has not been deleted.","error");
      $("umowMigStart").disabled=false;
      $("umowMigStart").textContent="RETRY / RESCAN";
    }finally{
      working=false;$("umowMigClose").disabled=false;
    }
  }
  launch.addEventListener("click",async()=>{
    overlay.hidden=false;
    if(!scan){
      status("Scanning local tablet records…");
      $("umowMigStart").disabled=true;
      try{scan=await scanTablet();setCounts(scan);status("Scan complete. Nothing has been uploaded yet.","success");$("umowMigStart").textContent="START INITIAL MIGRATION";}
      catch(error){status("Could not scan local database: "+(error.message||String(error)),"error");}
      $("umowMigStart").disabled=false;
    }
  });
  $("umowMigStart").addEventListener("click",async()=>{
    if(!scan){try{scan=await scanTablet();setCounts(scan);}catch(e){status(e.message,"error");return;}}
    if(!migrated&&!working){
      if(!confirm("Start copying all detected Season 1 / Season 2 records and photos to your private cloud account? The tablet copy will remain unchanged."))return;
      await runMigration();
    }
  });
  $("umowMigClose").addEventListener("click",()=>{if(!working)overlay.hidden=true;});
  async function updateMigrationVisibility(session) {
    if (session?.user?.email?.toLowerCase() !== EXPECTED_EMAIL) {
      launch.hidden = true;
      return;
    }
    try {
      const { client, user } = await getClient();
      const { data, error } = await client.from(TABLE).select("record_key")
        .eq("owner_id", user.id).eq("season", 0)
        .eq("namespace", "migration_manifest").eq("record_key", MIGRATION_KEY).limit(1);
      if (error) throw error;
      // The tablet's one-time transfer is already recorded. Automatic sync now
      // handles future changes, so do not show the old migration control again.
      launch.hidden = !!data?.length;
    } catch (error) {
      console.warn("UMW migration status check:", error);
      launch.hidden = true;
    }
  }
  window.addEventListener("umow-auth-state", event => {
    updateMigrationVisibility(event.detail).catch(error => console.warn(error));
  });
  const waitForAuth = setInterval(() => {
    if (document.body.classList.contains("umow-authenticated")) {
      updateMigrationVisibility({ user: { email: EXPECTED_EMAIL } }).catch(error => console.warn(error));
      clearInterval(waitForAuth);
    }
  }, 500);
})();