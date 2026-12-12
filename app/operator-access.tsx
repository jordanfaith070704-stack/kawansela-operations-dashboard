"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import styles from "./account-settings.module.css";

export function OperatorAccessBlocked() {
  const router = useRouter();

  async function leave() {
    await createClient().auth.signOut({ scope: "local" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }

  return (
    <main className={styles.blocked}>
      <section className={styles.panel}>
        <h1>Akses operator nonaktif</h1>
        <p>Hubungi Kawansela Master untuk mengaktifkan akses gerobak.</p>
        <div className={styles.actions}>
          <button data-ui="primary" className={styles.primary} type="button" onClick={() => window.location.reload()}>Cek kembali</button>
          <button data-ui="secondary" className={styles.secondary} type="button" onClick={() => void leave()}>Keluar</button>
        </div>
      </section>
    </main>
  );
}

export function OperatorAccessGuard({ userId, children }: { userId: string; children: ReactNode }) {
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    const verify = async () => {
      if (checking || document.visibilityState !== "visible") return;
      checking = true;
      try {
        const { data, error } = await createClient().from("memberships")
          .select("access_suspended").eq("user_id", userId).abortSignal(controller.signal).maybeSingle();
        if (!controller.signal.aborted && !error && (!data || data.access_suspended)) setBlocked(true);
      } finally {
        checking = false;
      }
    };
    const refresh = () => { void verify().catch(() => {}); };
    refresh();
    const interval = window.setInterval(refresh, 20_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [userId]);

  return blocked ? <OperatorAccessBlocked /> : children;
}
