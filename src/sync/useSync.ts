import { useCallback, useEffect, useRef, useState } from "react";
import { isAuthError } from "./dbxerr.ts";
import { dropboxRemote, finishAuthFromUrl, isConnected, startAuth } from "./dropbox.ts";
import { devicePhotos, pullPhotos, pushPhotos } from "./journalPhotos.ts";
import { mergeData, sameData } from "./merge.ts";
import { syncGarden } from "./remote.ts";
import type { GardenData } from "./types.ts";

export type SyncState = "off" | "idle" | "syncing" | "offline" | "error";

export interface Sync {
  state: SyncState;
  error: string;
  lastSync: string;
  dataBytes: number;
  warning: string;
  connected: boolean;
  /** The stored Dropbox login no longer works: the person has to reconnect. */
  expired: boolean;
  reconnect: () => void;
  syncNow: () => void;
  refreshConnection: () => void;
}

export function useSync(lib: GardenData, applyLib: (fn: (cur: GardenData) => GardenData) => void, flash: (m: string) => void, ready: boolean): Sync {
  const [state, setState] = useState<SyncState>(isConnected() ? "idle" : "off");
  const [error, setError] = useState("");
  const [lastSync, setLastSync] = useState("");
  const [dataBytes, setDataBytes] = useState(0);
  const [warning, setWarning] = useState("");
  const [connected, setConnected] = useState(isConnected());
  const [expired, setExpired] = useState(false);

  const libRef = useRef(lib);
  libRef.current = lib;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const synced = useRef<GardenData | null>(null);
  const busy = useRef(false);
  const again = useRef(false);
  const sentPhotos = useRef(new Set<string>());

  const run = useCallback(async () => {
    if (!isConnected() || !readyRef.current) return;
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    setState("syncing");
    try {
      const remote = dropboxRemote();
      // photos go first; one that fails waits for the next sync and never holds up the data
      let waiting = await pushPhotos(remote, libRef.current.logs, devicePhotos, sentPhotos.current).catch(() => 1);
      const res = await syncGarden(remote, libRef.current);
      synced.current = res.data;
      applyLib((cur) => {
        const merged = mergeData(cur, res.data);
        return sameData(merged, cur) ? cur : merged;
      });
      setDataBytes(res.dataBytes);
      await pullPhotos(remote, res.data.logs, devicePhotos).catch(() => { waiting++; });
      setWarning([res.warning, waiting ? "Some journal photos have not synced yet. They will be tried again." : ""].filter(Boolean).join(" "));
      setLastSync(new Date().toISOString());
      setError("");
      setExpired(false);
      setState("idle");
    } catch (e) {
      const offline = !navigator.onLine || (e instanceof TypeError && /fetch|network/i.test(e.message));
      const auth = isAuthError(e);
      if (auth) setExpired(true);
      setState(offline ? "offline" : "error");
      setError(offline ? "" : auth ? "Dropbox sign-in expired." : e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        setTimeout(run, 500);
      }
    }
  }, [applyLib]);

  useEffect(() => {
    if (!ready) return;
    finishAuthFromUrl()
      .then((r) => {
        if (r === "connected") {
          setConnected(true);
          flash("Dropbox connected.");
        }
      })
      .catch((e: Error) => {
        setState("error");
        setError(e.message);
      })
      .finally(() => void run());
  }, [ready, run, flash]);

  useEffect(() => {
    if (!connected || !ready) return;
    if (synced.current && sameData(lib, synced.current)) return;
    const t = setTimeout(() => void run(), 1500);
    return () => clearTimeout(t);
  }, [lib, connected, ready, run]);

  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && void run();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [run]);

  const refreshConnection = useCallback(() => {
    const c = isConnected();
    setConnected(c);
    setExpired(false);
    setState(c ? "idle" : "off");
    if (c) void run();
  }, [run]);

  /* the old login stays put until the new one replaces it, so backing out of Dropbox keeps the banner up */
  const reconnect = useCallback(() => {
    startAuth()
      .then((url) => {
        window.location.href = url;
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  return { state, error, lastSync, dataBytes, warning, connected, expired, reconnect, syncNow: () => void run(), refreshConnection };
}
