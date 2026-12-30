(() => {
  "use strict";
  const TABLE = "umw_sync_records", EVENTS = "umw_sync_events", BUCKET = "umw-media";
  const DB_NAME = "umow_contestant_database", DB_VERSION = 6;
  const EXPECTED_EMAIL = "dechavezbryan888@gmail.com";
  const DEVICE_KEY = "umow_sync_device_id";
  const META_PREFIX = "__umow_sync_seen__";
  const CURSOR_PREFIX = "__umow_sync_event_cursor__";
  const SYNCABLE_STORES = new Set(["contestants", "majorAwardPhotos", "swimwearPhotos", "fashionHousePhotos"]);
  let client = null, user = null, db = null, channel = null;
  let started = false, starting = false, initializationComplete = false, flushing = false, pulling = false, remoteApplying = 0;
  let statusNode = null, networkListenersAdded = false, retryHandle = null;
  const pendingKeys = new Set();

  function device() {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : "dev-" + Date.now() + "-" + Math.random().toString(36).slice(2);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  }
  const deviceId = device();
  const nativeSetItem = Storage.prototype.setItem;
  const nativeRemoveItem = Storage.prototype.removeItem;
  function shouldSyncLocal(key) {
    return String(key).startsWith("umow_") && key !== "umow_last_open_page" &&
      key !== DEVICE_KEY && key !== "umow_tablet_local_only" && !String(key).startsWith("umow_sync_");
  }
  Storage.prototype.setItem = function(key, value) {
    nativeSetItem.call(this, key, value);
    if (this === localStorage && !remoteApplying && shouldSyncLocal(String(key))) {
      queueLocalStorage(String(key), String(value)).catch(error => console.warn("UMW sync queue:", error));
    }
  };
  Storage.prototype.removeItem = function(key) {
    nativeRemoveItem.call(this, key);
    if (this === localStorage && !remoteApplying && shouldSyncLocal(String(key))) {
      queueDelete(seasonOfLocal(key), "local_storage", String(key)).catch(error => console.warn("UMW sync queue:", error));
    }
  };

  function status(label, state = "offline", detail = "") {
    if (!statusNode) {
      statusNode = document.createElement("span");
      statusNode.id = "umowCloudStatus";
      statusNode.className = "umow-cloud-status";
      const topbar = document.querySelector(".topbar");
      topbar?.insertBefore(statusNode, document.querySelector(".season-switcher"));
      const recoverButton = document.createElement("button");
      recoverButton.type = "button";
      recoverButton.id = "umowTabletRecovery";
      recoverButton.className = "outline-button";
      recoverButton.textContent = "REPAIR THIS DEVICE";
      recoverButton.title = "Restore missing UMW records while keeping this device connected to cloud sync.";
      recoverButton.addEventListener("click", async () => {
        if (!confirm("Restore missing contestants, photos and season records from the cloud to this tablet? Existing tablet records will be kept. Automatic cloud syncing will remain enabled.")) return;
        recoverButton.disabled = true;
        recoverButton.textContent = "RESTORING…";
        try {
          const result = await recoverCloudSnapshotToThisDevice();
          alert("Recovery complete: " + result.restored + " missing records restored; " + result.skipped + " existing records kept. Automatic cloud sync remains enabled. The page will reload.");
          window.location.reload();
        } catch (error) {
          console.error("UMW tablet recovery:", error);
          alert("Recovery was not completed: " + (error.message || error));
          recoverButton.disabled = false;
          recoverButton.textContent = "RESTORE TO THIS TABLET";
        }
      });
      topbar?.insertBefore(recoverButton, document.querySelector(".season-switcher"));
    }
    if (statusNode) {
      statusNode.dataset.state = state;
      statusNode.textContent = "● " + label;
      statusNode.title = detail || label;
      // Routine background syncing stays invisible; show only states needing attention.
      statusNode.hidden = state === "online" || state === "syncing";
    }
  }
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("contestants")) {
          const s = d.createObjectStore("contestants", { keyPath: "id" });
          s.createIndex("season", "season", { unique: false });
        }
        if (!d.objectStoreNames.contains("majorAwardPhotos")) {
          const s = d.createObjectStore("majorAwardPhotos", { keyPath: "id" });
          s.createIndex("season", "season", { unique: false });
        }
        if (!d.objectStoreNames.contains("swimwearPhotos")) {
          const s = d.createObjectStore("swimwearPhotos", { keyPath: "id" });
          s.createIndex("season", "season", { unique: false });
        }
        if (!d.objectStoreNames.contains("fashionHousePhotos")) {
          const s = d.createObjectStore("fashionHousePhotos", { keyPath: "id" });
          s.createIndex("season", "season", { unique: false });
        }
        if (!d.objectStoreNames.contains("syncOutbox")) {
          const s = d.createObjectStore("syncOutbox", { keyPath: "id" });
          s.createIndex("createdAt", "createdAt", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("Close other UMW tabs and reload to finish the local database upgrade."));
    });
  }
  function tx(storeName, mode, action) {
    return new Promise((resolve, reject) => {
      if (!db) return reject(new Error("Local database is unavailable."));
      const t = db.transaction(storeName, mode), s = t.objectStore(storeName);
      let req;
      try { req = action(s); }
      catch (e) { t.abort(); reject(e); return; }
      t.oncomplete = () => resolve(req?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error("Local transaction aborted."));
    });
  }
  function seasonOfLocal(key) {
    const m = String(key).match(/^umow_season_(\d+)_/);
    return m ? Number(m[1]) : 0;
  }
  function signature(season, namespace, key) {
    return Number(season) + "|" + namespace + "|" + String(key);
  }
  function metaKey(season, namespace, key) {
    return META_PREFIX + signature(season, namespace, key);
  }
  function seen(season, namespace, key) {
    return Number(localStorage.getItem(metaKey(season, namespace, key)) || 0) || 0;
  }
  function markSeen(season, namespace, key, stamp) {
    nativeSetItem.call(localStorage, metaKey(season, namespace, key), String(stamp));
  }
  function cursorKey() { return CURSOR_PREFIX + (user?.id || ""); }
  function getCursor() { return Number(localStorage.getItem(cursorKey()) || 0) || 0; }
  function setCursor(id) { nativeSetItem.call(localStorage, cursorKey(), String(id)); }
  function hash(value) {
    let h = 2166136261;
    for (const ch of String(value)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  }
  const ext = type => ({
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
    "image/gif": "gif", "image/avif": "avif"
  }[type] || "bin");
  async function blobFromDataUrl(url) { return await (await fetch(url)).blob(); }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  async function serialize(value, path, ctx) {
    if (value instanceof Blob) {
      if (value.size > 15 * 1024 * 1024) throw new Error("A photo exceeds the 15 MB per-file cloud limit.");
      const objectPath = ctx.owner + "/sync/" + ctx.season + "/" +
        hash(ctx.namespace + "|" + ctx.key + "|" + path) + "." + ext(value.type);
      const { error } = await client.storage.from(BUCKET).upload(objectPath, value, {
        upsert: true, contentType: value.type || "application/octet-stream", cacheControl: "3600"
      });
      if (error) throw error;
      return { __umw_cloud_photo: true, path: objectPath, contentType: value.type || "application/octet-stream", size: value.size, returnAs: "blob" };
    }
    if (typeof value === "string" && value.startsWith("data:image/")) {
      const marker = await serialize(await blobFromDataUrl(value), path, ctx);
      marker.returnAs = "dataUrl";
      return marker;
    }
    if (Array.isArray(value)) {
      const out = [];
      for (let i = 0; i < value.length; i++) out.push(await serialize(value[i], path + "[" + i + "]", ctx));
      return out;
    }
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = await serialize(item, path + "." + key, ctx);
      return out;
    }
    return value;
  }
  async function deserialize(value, keyName = "") {
    if (Array.isArray(value)) {
      const out = [];
      for (const item of value) out.push(await deserialize(item));
      return out;
    }
    if (value && typeof value === "object" && value.__umw_cloud_photo && value.path) {
      const { data, error } = await client.storage.from(BUCKET).download(value.path);
      if (error) throw error;
      return (value.returnAs === "dataUrl" || keyName === "dataUrl") ? await blobToDataUrl(data) : data;
    }
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = await deserialize(item, key);
      return out;
    }
    return value;
  }
  async function enqueue(item) {
    if (!db || !user) return;
    const entry = { id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random(), ...item, createdAt: Date.now() };
    await tx("syncOutbox", "readwrite", store => store.put(entry));
    pendingKeys.add(signature(entry.season, entry.namespace, entry.record_key));
    if (navigator.onLine) flush().catch(() => {});
  }
  async function queueRecord(season, namespace, key, payload) {
    if (!started || !user || localStorage.getItem("umow_tablet_local_only") === "true") return;
    return enqueue({ operation: "upsert", season: Number(season) || 0, namespace, record_key: String(key), payload });
  }
  async function queueDelete(season, namespace, key) {
    if (!started || !user || localStorage.getItem("umow_tablet_local_only") === "true") return;
    return enqueue({ operation: "delete", season: Number(season) || 0, namespace, record_key: String(key), payload: null });
  }
  async function queueLocalStorage(key, raw) {
    return queueRecord(seasonOfLocal(key), "local_storage", key, { raw });
  }

  async function flush() {
    if (flushing || !navigator.onLine || !user || !client || !db) return;
    flushing = true;
    status("Syncing", "syncing", "Uploading saved changes.");
    try {
      const rows = (await tx("syncOutbox", "readonly", store => store.getAll())) || [];
      rows.sort((a, b) => a.createdAt - b.createdAt);
      for (const row of rows) {
        let result;
        if (row.operation === "delete") {
          result = await client.from(TABLE).delete().eq("owner_id", user.id)
            .eq("season", row.season).eq("namespace", row.namespace).eq("record_key", row.record_key);
        } else {
          const payload = await serialize(row.payload, "root", {
            owner: user.id, season: row.season, namespace: row.namespace, key: row.record_key
          });
          result = await client.from(TABLE).upsert({
            owner_id: user.id, season: row.season, namespace: row.namespace,
            record_key: row.record_key, payload, updated_at: new Date().toISOString(),
            origin_device: deviceId
          }, { onConflict: "owner_id,season,namespace,record_key" });
        }
        if (result.error) throw result.error;
        await tx("syncOutbox", "readwrite", store => store.delete(row.id));
      }
      pendingKeys.clear();
      const remaining = (await tx("syncOutbox", "readonly", store => store.getAll())) || [];
      for (const row of remaining) pendingKeys.add(signature(row.season, row.namespace, row.record_key));
      status(remaining.length ? "Waiting to sync" : "Synced", remaining.length ? "offline" : "online",
        remaining.length ? remaining.length + " changes remain queued." : "All saved changes are synchronized.");
    } catch (error) {
      console.error("UMW cloud sync:", error);
      status("Waiting to sync", "offline", error.message || "Cloud connection unavailable.");
    } finally {
      flushing = false;
    }
  }

  async function applyUpsert(event, force = false, preserveLocalSnapshot = true) {
    const sig = signature(event.season, event.namespace, event.record_key);
    if (pendingKeys.has(sig) || event.source_device === deviceId) return;
    const stamp = Date.parse(event.changed_at || event.updated_at) || Date.now();
    if (stamp <= seen(event.season, event.namespace, event.record_key)) return;

    if (event.namespace === "local_storage") {
      if (event.record_key === "umow_last_open_page") {
        markSeen(event.season, event.namespace, event.record_key, stamp);
        return;
      }
      if (typeof event.payload?.raw === "string") {
        // Cloud snapshot is authoritative for season progress on every signed-in
        // device. Pending local edits are protected by pendingKeys above; otherwise
        // retaining an existing laptop value can block restoration of the tablet's
        // completed season history.
        remoteApplying++;
        try { nativeSetItem.call(localStorage, event.record_key, event.payload.raw); }
        finally { remoteApplying--; }
      }
    } else if (event.namespace.startsWith("indexeddb_")) {
      const storeName = event.namespace.slice("indexeddb_".length);
      if (!SYNCABLE_STORES.has(storeName)) return;
      const current = await tx(storeName, "readonly", store => store.get(event.record_key));
      if (current) {
        const localStamp = Number(current.updatedAt) || Date.parse(current.updatedAt) || 0;
        const remoteStamp = Number(event.payload?.updatedAt) || Date.parse(event.payload?.updatedAt) || stamp;
        if ((force && localStamp >= remoteStamp) || (!force && localStamp > remoteStamp)) {
          markSeen(event.season, event.namespace, event.record_key, stamp);
          if (localStamp > remoteStamp) {
            await enqueue({ operation: "upsert", season: event.season, namespace: event.namespace,
              record_key: event.record_key, payload: current });
          }
          return;
        }
      }
      const value = await deserialize(event.payload);
      await tx(storeName, "readwrite", store => store.put(value));
    } else {
      markSeen(event.season, event.namespace, event.record_key, stamp);
      return;
    }
    markSeen(event.season, event.namespace, event.record_key, stamp);
  }

  async function applyDelete(event) {
    const sig = signature(event.season, event.namespace, event.record_key);
    if (pendingKeys.has(sig)) return;
    // DELETE events inherit the deleted row's previous origin_device from the database trigger,
    // not the device that issued the DELETE. Do not suppress them by source_device.
    const stamp = Date.parse(event.changed_at) || Date.now();
    if (stamp <= seen(event.season, event.namespace, event.record_key)) return;
    if (event.namespace === "local_storage") {
      if (event.record_key !== "umow_last_open_page") {
        remoteApplying++;
        try { nativeRemoveItem.call(localStorage, event.record_key); }
        finally { remoteApplying--; }
      }
    } else if (event.namespace.startsWith("indexeddb_")) {
      const storeName = event.namespace.slice("indexeddb_".length);
      if (SYNCABLE_STORES.has(storeName)) {
        const current = await tx(storeName, "readonly", store => store.get(event.record_key));
        const localStamp = Number(current?.updatedAt) || Date.parse(current?.updatedAt) || 0;
        if (current && localStamp > stamp) {
          markSeen(event.season, event.namespace, event.record_key, stamp);
          await enqueue({ operation: "upsert", season: event.season, namespace: event.namespace,
            record_key: event.record_key, payload: current });
          return;
        }
        await tx(storeName, "readwrite", store => store.delete(event.record_key));
      }
    }
    markSeen(event.season, event.namespace, event.record_key, stamp);
  }
  async function applyEvent(event) {
    // Realtime can echo this device's own writes. Local state is already current,
    // so applying the echo would unnecessarily rebuild the active page and flash photos.
    if (event.source_device === deviceId) {
      markSeen(event.season, event.namespace, event.record_key,
        Date.parse(event.changed_at) || Date.now());
      return;
    }
    if (event.operation === "delete") await applyDelete(event);
    else await applyUpsert(event, false);
    window.dispatchEvent(new CustomEvent("umow-cloud-record-updated", { detail: event }));
  }

  async function pullMissedEvents() {
    if (pulling || !navigator.onLine || !client || !user) return;
    pulling = true;
    try {
      let cursor = getCursor();
      for (;;) {
        const { data, error } = await client.from(EVENTS)
          .select("id,season,namespace,record_key,operation,payload,source_device,changed_at")
          .eq("owner_id", user.id).gt("id", cursor).order("id", { ascending: true }).limit(250);
        if (error) throw error;
        if (!data?.length) break;
        for (const event of data) {
          await applyEvent(event);
          cursor = Number(event.id);
          setCursor(cursor);
        }
        if (data.length < 250) break;
      }
    } finally {
      pulling = false;
    }
  }
  async function remoteRows() {
    const all = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client.from(TABLE)
        .select("season,namespace,record_key,payload,updated_at,origin_device")
        .eq("owner_id", user.id).order("updated_at", { ascending: true }).range(offset, offset + 499);
      if (error) throw error;
      all.push(...(data || []));
      if (!data || data.length < 500) break;
    }
    return all;
  }
  async function seedLocalRecordsMissingFromCloud(cloudRows) {
    const cloudKeys = new Set(cloudRows.map(row => signature(row.season, row.namespace, row.record_key)));
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !shouldSyncLocal(key)) continue;
      const season = seasonOfLocal(key), sig = signature(season, "local_storage", key);
      if (!cloudKeys.has(sig) && !pendingKeys.has(sig)) {
        await enqueue({ operation: "upsert", season, namespace: "local_storage", record_key: key,
          payload: { raw: localStorage.getItem(key) } });
      }
    }
    for (const storeName of SYNCABLE_STORES) {
      const records = (await tx(storeName, "readonly", store => store.getAll())) || [];
      for (const record of records) {
        if (!record || record.id === undefined || record.id === null) continue;
        const season = Number(record.season) || 0;
        const sig = signature(season, "indexeddb_" + storeName, record.id);
        if (!cloudKeys.has(sig) && !pendingKeys.has(sig)) {
          await enqueue({ operation: "upsert", season, namespace: "indexeddb_" + storeName,
            record_key: String(record.id), payload: record });
        }
      }
    }
  }
  async function recoverCloudSnapshotToThisDevice() {
    if (!client || !user || !navigator.onLine) throw new Error('Connect to the internet and sign in as the UMW Director before restoring.');
    if (!db) db = await openDb();
    const rows = await remoteRows();
    let restored = 0, skipped = 0, failed = 0;
    for (const row of rows) {
      try {
        if (row.namespace === 'local_storage') {
          if (row.record_key === 'umow_last_open_page' || localStorage.getItem(row.record_key) !== null) { skipped++; continue; }
          if (typeof row.payload?.raw === 'string') {
            remoteApplying++;
            try { nativeSetItem.call(localStorage, row.record_key, row.payload.raw); } finally { remoteApplying--; }
            restored++;
          }
        } else if (row.namespace.startsWith('indexeddb_')) {
          const storeName = row.namespace.slice('indexeddb_'.length);
          if (!SYNCABLE_STORES.has(storeName)) { skipped++; continue; }
          const existing = await tx(storeName, 'readonly', store => store.get(row.record_key));
          if (existing) { skipped++; continue; }
          const value = await deserialize(row.payload);
          await tx(storeName, 'readwrite', store => store.put(value));
          restored++;
        } else skipped++;
      } catch (error) { failed++; console.error('UMW tablet recovery failed:', row.namespace, row.record_key, error); }
    }
    if (failed) throw new Error('Restored ' + restored + ' missing records; ' + failed + ' records need attention. Existing local records were kept.');
    for (const row of rows) {
      if (row.namespace !== 'local_storage' || !['umow_current_season', 'umow_active_season'].includes(row.record_key) || typeof row.payload?.raw !== 'string') continue;
      const season = Number.parseInt(row.payload.raw, 10);
      if (Number.isInteger(season) && season > 0) {
        remoteApplying++;
        try { nativeSetItem.call(localStorage, row.record_key, String(season)); }
        finally { remoteApplying--; }
      }
    }
    nativeRemoveItem.call(localStorage, 'umow_tablet_local_only');
    status('Cloud ready', 'online', 'Missing records restored. Automatic cloud sync remains enabled.');
    await subscribe();
    await pullMissedEvents();
    await hydrate();
    await flush();
    return { total: rows.length, restored, skipped };
  }
  async function hydrate() {
    await pullMissedEvents();
    const localContestants = (await tx("contestants", "readonly", store => store.count())) || 0;
    const preserveLocalSnapshot = localContestants > 0;
    const rows = await remoteRows();
    let restored = 0, failed = 0;
    for (const row of rows) {
      try {
        await applyUpsert(row, true, preserveLocalSnapshot);
        restored++;
      } catch (error) {
        failed++;
        console.error("UMW restore failed:", row.namespace, row.record_key, error);
      }
    }
    await seedLocalRecordsMissingFromCloud(rows);
    if (failed) status("Partial restore", "offline", failed + " cloud records could not be restored. " + restored + " checked.");
    else status("Cloud ready", "online", restored + " cloud records checked.");
    return { total: rows.length, failed };
  }
  async function subscribe() {
    if (channel || !client || !user) return;
    channel = client.channel("umw-sync-" + user.id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: EVENTS, filter: "owner_id=eq." + user.id },
        payload => applyEvent(payload.new).catch(error => {
          console.error("UMW realtime event:", error);
          status("Sync issue", "offline", error.message || "Could not apply a cloud update.");
        }))
      .subscribe(state => {
        if (state === "SUBSCRIBED") {
          status("Live", "online", "Automatic real-time sync is connected.");
          flush().catch(error => status("Reconnecting", "offline", error.message));
        } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(state)) {
          status("Reconnecting", "offline", "Realtime is reconnecting; missed changes will be recovered.");
        }
      });
  }
  async function start() {
    if (started || starting) return;
    starting = true;
    try {
      if (db) { db.close(); db = null; }
      db = await openDb();
      client = window.UMOWAuth?.client;
      if (!client) { status("Local mode", "offline", "Sign in to activate cloud sync."); return; }
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      user = data.session?.user || null;
      if (!user || user.email?.toLowerCase() !== EXPECTED_EMAIL) {
        status("Local mode", "offline", "Sign in with the UMW Director account for cloud sync.");
        return;
      }
      if (localStorage.getItem("umow_tablet_local_only") === "true") {
        nativeRemoveItem.call(localStorage, "umow_tablet_local_only");
      }
      const queued = (await tx("syncOutbox", "readonly", store => store.getAll())) || [];
      pendingKeys.clear();
      for (const item of queued) pendingKeys.add(signature(item.season, item.namespace, item.record_key));
      started = true;
      if (!networkListenersAdded) {
        networkListenersAdded = true;
        window.addEventListener("online", async () => {
          try { await subscribe(); await pullMissedEvents(); await hydrate(); await flush(); }
          catch (error) { status("Waiting to sync", "offline", error.message || "Cloud reconnect pending."); }
        });
        window.addEventListener("offline", () => status("Offline", "offline", "Changes remain saved locally."));
        retryHandle = window.setInterval(() => {
          if (navigator.onLine && started) {
            pullMissedEvents().then(flush).catch(error => status("Reconnecting", "offline", error.message));
          }
        }, 30000);
      }
      if (navigator.onLine) {
        await subscribe();
        // First-time bootstrap: establish a history boundary before restoring the
        // current cloud snapshot. This avoids replaying old migration events over
        // data already present on the primary tablet.
        if (localStorage.getItem(cursorKey()) === null) {
          const { data: latest, error: cursorError } = await client.from(EVENTS)
            .select("id").eq("owner_id", user.id).order("id", { ascending: false }).limit(1);
          if (cursorError) throw cursorError;
          setCursor(Number(latest?.[0]?.id || 0));
        }
        // Read the cloud snapshot before choosing a season. Season pointers are
        // global local-storage records (season 0), so a stale tablet pointer must
        // never make the app open Season 1 while the cloud says Season 2.
        const cloudRows = await remoteRows();
        for (const row of cloudRows) {
          if (row.namespace !== "local_storage" ||
              !["umow_current_season", "umow_active_season"].includes(row.record_key) ||
              typeof row.payload?.raw !== "string") continue;
          const season = Number.parseInt(row.payload.raw, 10);
          if (Number.isInteger(season) && season > 0) {
            remoteApplying++;
            try { nativeSetItem.call(localStorage, row.record_key, String(season)); }
            finally { remoteApplying--; }
          }
        }
        // Recover the global season pointer from the season-scoped cloud records.
        // The Season 3 contestant archive is authoritative evidence that Season 3
        // exists even if an older device/cloud pointer still says Season 2.
        const highestCloudSeason = cloudRows.reduce((highest, row) =>
          row.namespace === "indexeddb_contestants" ? Math.max(highest, Number(row.season) || 0) : highest, 0);
        const storedCurrentSeason = Number.parseInt(localStorage.getItem("umow_current_season") || "1", 10) || 1;
        if (highestCloudSeason > storedCurrentSeason) {
          remoteApplying++;
          try {
            nativeSetItem.call(localStorage, "umow_current_season", String(highestCloudSeason));
            nativeSetItem.call(localStorage, "umow_active_season", String(highestCloudSeason));
          } finally { remoteApplying--; }
          // Queue the corrected global pointers so other devices receive the same
          // authoritative season list on their next sync.
          await queueLocalStorage("umow_current_season", String(highestCloudSeason));
          await queueLocalStorage("umow_active_season", String(highestCloudSeason));
        }
        const activeSeason = Number.parseInt(localStorage.getItem("umow_active_season") ||
          localStorage.getItem("umow_current_season") || "1", 10) || 1;
        const cloudActiveCount = cloudRows.filter(row =>
          row.namespace === "indexeddb_contestants" && Number(row.season) === activeSeason).length;
        const localRecords = (await tx("contestants", "readonly", store => store.getAll())) || [];
        const localActiveCount = localRecords.filter(row => Number(row.season) === activeSeason).length;
        // Missing-only recovery is needed whenever this device has fewer records
        // for the authoritative active season than the cloud snapshot, not merely
        // when its entire IndexedDB database is empty. Existing records are kept.
        if (localActiveCount < cloudActiveCount) {
          await recoverCloudSnapshotToThisDevice();
        } else {
          await hydrate();
          await pullMissedEvents();
          await flush();
        }
      } else {
        status("Offline", "offline", "Changes remain saved locally and will sync when internet returns.");
      }
    } catch (error) {
      console.error("UMW sync init:", error);
      status("Waiting to sync", "offline", error.message || "Cloud sync will retry when possible.");
      started = !!user;
    } finally {
      starting = false;
      initializationComplete = true;
      window.dispatchEvent(new CustomEvent("umow-sync-initialized", {
        detail: { authenticated: !!user, status: statusNode?.dataset.state || "unknown" }
      }));
    }
  }
  async function stop() {
    if (channel && client) await client.removeChannel(channel);
    channel = null;
    started = false;
    user = null;
    pendingKeys.clear();
    if (db) { db.close(); db = null; }
  }

  window.UMOWCloudSync = {
    start, stop, queueRecord, queueDelete, queueLocalStorage, flush, refresh: hydrate, recoverCloudSnapshotToThisDevice,
    get deviceId() { return deviceId; },
    get status() { return statusNode?.dataset.state || "unknown"; },
    get initialized() { return initializationComplete; }
  };
  window.addEventListener("umow-auth-state", event => {
    if (event.detail?.user) start().catch(error => console.warn("UMW sync start:", error));
    else {
      stop().catch(error => console.warn("UMW sync stop:", error));
      status("Local mode", "offline", "Sign in to activate cloud sync.");
    }
  });
})();