import { useState } from "react";
import { APP_VERSION } from "../config.ts";
import { disconnect, finishAuthWithCode, getAppKey, isConnected, setAppKey, startAuth } from "../sync/dropbox.ts";
import { devicePhotos } from "../sync/journalPhotos.ts";
import type { Sync } from "../sync/useSync.ts";
import { openFeedback } from "../feedback.ts";
import type { Store } from "../store.ts";
import { SEED_ITEMS } from "../seed.ts";
import { withTomb } from "../sync/merge.ts";
import { Sheet } from "../ui.tsx";
import { dripSettings, rules } from "../engine.ts";

export function SettingsSheet({ store, sync, onClose }: { store: Store; sync: Sync; onClose: () => void }) {
  const s = store.data.meta.settings;
  const [key, setKey] = useState(getAppKey());
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");

  const connect = async (manual: boolean) => {
    try {
      setAppKey(key);
      const url = await startAuth(manual);
      if (manual) window.open(url, "_blank");
      else window.location.href = url;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };
  const finish = async () => {
    try {
      await finishAuthWithCode(code);
      setCode("");
      sync.refreshConnection();
      setMsg("Connected.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };
  const exportJson = async () => {
    const photos: Record<string, string> = {}; // journal photos live outside the data, so the export carries them too
    for (const l of store.data.logs) {
      const p = l.photo ? await devicePhotos.get(l.photo).catch(() => null) : null;
      if (p) photos[l.photo!] = p;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify({ ...store.data, photos }, null, 1)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `garden-journal-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const r = rules(store.data);
  const num = (v: string, apply: (n: number) => void, min = 0) => {
    const n = parseFloat(v);
    if (!Number.isNaN(n) && n >= min) apply(n);
  };
  const round = (v: string) => Math.round(parseFloat(v) * 100) / 100;

  return (
    <Sheet title="Settings" onClose={onClose}>
      <h3>Dropbox sync</h3>
      {isConnected() ? (
        <>
          <p className="muted">Connected. {sync.lastSync ? `Last sync ${new Date(sync.lastSync).toLocaleTimeString()}.` : ""} {sync.dataBytes ? `Data file ${(sync.dataBytes / 1000).toFixed(1)} KB of 1000 KB.` : ""}</p>
          {sync.warning && <p className="muted">{sync.warning}</p>}
          {sync.error && <p className="err">{sync.error}</p>}
          <div className="btnrow">
            <button className="btn" onClick={sync.syncNow}>Sync now</button>
            <button className="btn danger" onClick={() => { disconnect(); sync.refreshConnection(); }}>Disconnect</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">Data stays on this phone until you connect Dropbox. Sync keeps it safe and shared between phones.</p>
          <label className="lbl">Dropbox app key<input className="field" value={key} onChange={(e) => setKey(e.target.value)} autoCapitalize="none" /></label>
          <div className="btnrow">
            <button className="btn primary" disabled={!key.trim()} onClick={() => void connect(false)}>Connect</button>
            <button className="btn" disabled={!key.trim()} onClick={() => void connect(true)}>Get a code</button>
          </div>
          <div className="btnrow">
            <input className="field" placeholder="Paste the code" value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn" disabled={!code.trim()} onClick={() => void finish()}>Finish</button>
          </div>
        </>
      )}
      {msg && <p className="muted">{msg}</p>}

      <h3>Look</h3>
      <label className="check-row"><input type="checkbox" checked={s.plain} onChange={(e) => store.setSettings({ plain: e.target.checked })} /> Plain mode (no paper texture or pencil wobble, easier in bright sun)</label>

      <h3>Weather location</h3>
      <p className="muted small">City-level coordinates, rounded to 2 decimals. Used only for the rain forecast.</p>
      <div className="btnrow">
        <input className="field" inputMode="decimal" value={s.lat} onChange={(e) => { const v = round(e.target.value); if (!Number.isNaN(v)) store.setSettings({ lat: v }); }} />
        <input className="field" inputMode="decimal" value={s.lon} onChange={(e) => { const v = round(e.target.value); if (!Number.isNaN(v)) store.setSettings({ lon: v }); }} />
      </div>

      <h3>Plot and garden rules</h3>
      <p className="muted small">Plot size draws the map. The rules drive reminders: tend the plot before the idle limit, a monthly weed check before the walk-through, and yearly tree pruning under the height limit. 0 turns a rule off.</p>
      <div className="climate">
        <label className="lbl">Plot width (ft)<input className="field" inputMode="decimal" defaultValue={r.plotWIn / 12} onBlur={(e) => num(e.target.value, (v) => store.setSettings({ plotWIn: Math.round(v * 2) * 6 }), 2)} /></label>
        <label className="lbl">Plot depth (ft)<input className="field" inputMode="decimal" defaultValue={r.plotHIn / 12} onBlur={(e) => num(e.target.value, (v) => store.setSettings({ plotHIn: Math.round(v * 2) * 6 }), 2)} /></label>
        <label className="lbl">Tend at least every (days)<input className="field" inputMode="numeric" defaultValue={r.idleDays} onBlur={(e) => num(e.target.value, (v) => store.setSettings({ idleDays: v }))} /></label>
        <label className="lbl">Tree and trellis limit (ft)<input className="field" inputMode="numeric" defaultValue={r.maxHeightFt} onBlur={(e) => num(e.target.value, (v) => store.setSettings({ maxHeightFt: v }))} /></label>
        <label className="lbl">Weed limit (%)<input className="field" inputMode="numeric" defaultValue={r.weedPct} onBlur={(e) => num(e.target.value, (v) => store.setSettings({ weedPct: v }))} /></label>
      </div>

      <h3>Drip timer</h3>
      <p className="muted small">What the timer is set to now. The Today tab compares it with the week's weather and only suggests a change of 10 minutes or more.</p>
      <div className="climate">
        <label className="lbl">Minutes per run<input className="field" inputMode="numeric" defaultValue={dripSettings(store.data).minutes} onBlur={(e) => num(e.target.value, (v) => store.setSettings({ dripMinutes: v }), 1)} /></label>
        <label className="lbl">Runs per week (6 am)<input className="field" inputMode="numeric" defaultValue={dripSettings(store.data).days} onBlur={(e) => num(e.target.value, (v) => store.setSettings({ dripDays: Math.min(7, v) }), 1)} /></label>
      </div>

      <h3>Map</h3>
      <button className="btn" onClick={() => { if (window.confirm("Replace the map's beds and trees with the starter layout? Plants stay.")) {
        const now = Date.now();
        store.apply((cur) => {
          let meta = cur.meta;
          for (const it of cur.items) if (!SEED_ITEMS.some((x) => x.id === it.id)) meta = withTomb(meta, "items", it.id, now);
          return { ...cur, items: SEED_ITEMS.map((x) => ({ ...x, updated: now })), meta };
        });
      } }}>Reset map to starter layout</button>

      <h3>Help</h3>
      <div className="btnrow">
        <button className="btn" onClick={() => { onClose(); openFeedback(); }}>Send feedback</button>
        <button className="btn" onClick={() => void exportJson()}>Export my data</button>
      </div>
      <p className="muted small">Garden Journal {APP_VERSION}</p>
    </Sheet>
  );
}
