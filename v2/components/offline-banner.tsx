"use client";

// Offline honesty banner (Dec 26, 2026): plain copy when the device
// loses its connection. Most of FieldNDesk needs a connection;
// captures saved on the phone queue in the outbox and sync later.

import { useEffect, useState } from "react";

export function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  if (!offline) return null;
  return (
    <div className="offline-banner" role="alert">
      You&rsquo;re offline. Most of FieldNDesk needs a connection — anything you
      capture on this phone stays saved here and syncs when you&rsquo;re back online.
    </div>
  );
}
