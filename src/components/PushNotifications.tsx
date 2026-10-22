import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { getPushStatus, sendTestPush, subscribePush, unsubscribePush } from "@/lib/push.functions";

/**
 * "Notify this phone when a trade fills". Registers the push-only service
 * worker (/push-sw.js: it shows notifications and caches nothing), asks for
 * permission, and hands the subscription to the server.
 */

function keyToBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const norm = b64u.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(norm + "=".repeat((4 - (norm.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bufToB64u(buf: ArrayBuffer | null): string {
  if (!buf) return "";
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type Support = "checking" | "ok" | "unsupported" | "needs-home-screen";

export function PushNotifications() {
  const status = useServerFn(getPushStatus);
  const subscribe = useServerFn(subscribePush);
  const unsubscribe = useServerFn(unsubscribePush);
  const test = useServerFn(sendTestPush);
  const [support, setSupport] = useState<Support>("checking");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const [phones, setPhones] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const hasApi = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
      if (!hasApi) {
        if (alive) setSupport(ios && !standalone ? "needs-home-screen" : "unsupported");
        return;
      }
      let ep: string | null = null;
      try {
        const reg = await navigator.serviceWorker.getRegistration("/push-sw.js");
        ep = (await reg?.pushManager.getSubscription())?.endpoint ?? null;
      } catch {
        ep = null;
      }
      try {
        const s = await status({ data: { endpoint: ep } });
        if (!alive) return;
        setEndpoint(ep);
        setOn(s.subscribed);
        setPhones(s.phones);
        setSupport(s.publicKey ? "ok" : "unsupported");
        if (!s.publicKey) setMsg({ ok: false, text: "Phone notifications are not configured on the server yet." });
      } catch (e) {
        if (alive) setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not read the notification setting." });
      }
    })();
    return () => {
      alive = false;
    };
  }, [status]);

  const turnOn = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const s = await status({ data: { endpoint: null } });
      if (!s.publicKey) throw new Error("Phone notifications are not configured on the server yet.");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Notifications are not allowed for this site. Allow them in the phone's settings, then try again.");
      const reg = await navigator.serviceWorker.register("/push-sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(s.publicKey) }));
      const r = await subscribe({
        data: { endpoint: sub.endpoint, p256dh: bufToB64u(sub.getKey("p256dh")), auth: bufToB64u(sub.getKey("auth")), userAgent: navigator.userAgent.slice(0, 300) },
      });
      if (!r.ok) throw new Error(r.reason);
      setEndpoint(sub.endpoint);
      setOn(true);
      setPhones((n) => n + 1);
      setMsg({ ok: true, text: "On. This phone is notified when a live Kraken buy fills, and when a stop-loss or take-profit sells." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not turn notifications on." });
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/push-sw.js");
      const sub = await reg?.pushManager.getSubscription();
      const ep = sub?.endpoint ?? endpoint;
      await sub?.unsubscribe();
      if (ep) await unsubscribe({ data: { endpoint: ep } });
      setOn(false);
      setPhones((n) => Math.max(0, n - 1));
      setMsg({ ok: true, text: "Off for this phone." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not turn notifications off." });
    } finally {
      setBusy(false);
    }
  };

  const onTest = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await test({ data: { endpoint } });
      setMsg({ ok: r.ok, text: r.detail });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "The test was not sent." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6 border-t-2 border-line pt-4" aria-labelledby="push-h">
      <h2 id="push-h" className="text-xl">Phone notifications</h2>
      <label className="mt-3 flex min-h-11 items-center gap-3 font-mono text-sm">
        <input
          type="checkbox"
          className="size-6"
          checked={on}
          disabled={busy || support !== "ok"}
          onChange={(e) => void (e.target.checked ? turnOn() : turnOff())}
        />
        Notify this phone when a trade fills
      </label>
      <button
        type="button"
        onClick={() => void onTest()}
        disabled={busy || !on}
        className="stencil mt-2 min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs hard-sm disabled:opacity-50"
      >
        Send test notification
      </button>
      <p className="mt-2 font-mono text-xs text-ink-muted">
        {phones} phone{phones === 1 ? "" : "s"} subscribed on this account. A notification is sent once per fill: when a live Kraken buy fills (with its stop-loss and take-profit), and when a stop-loss or take-profit sells. Tapping it opens My Desk. Notifications never hold up a trade.
      </p>
      <div className="mt-2 border-2 border-line-soft p-3 text-sm">
        <p className="stencil text-ink-muted">On iPhone</p>
        <p className="mt-1">
          This works only on iOS 16.4 or later, and only from the Home Screen app: in Safari tap Share, then Add to Home Screen. Open TEMP Agency from that icon, come back to this page, and turn the switch on. Allow notifications when the phone asks.
        </p>
      </div>
      {support === "needs-home-screen" && (
        <p role="status" className="mt-2 border-2 border-tie p-2 font-mono text-xs">
          This browser cannot receive notifications here. On iPhone, add TEMP Agency to the Home Screen and open it from the icon first.
        </p>
      )}
      {support === "unsupported" && !msg && (
        <p role="status" className="mt-2 font-mono text-xs">This browser does not support web notifications.</p>
      )}
      {msg && (
        <p role="status" className={`mt-2 break-words font-mono text-xs ${msg.ok ? "" : "border-2 border-tie p-2"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
