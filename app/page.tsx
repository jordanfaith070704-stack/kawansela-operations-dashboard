import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { DashboardShell } from "./dashboard-shell";
import { StockActorProvider } from "./stock-movement-pending";
import { OperatorAccessBlocked, OperatorAccessGuard } from "./operator-access";
import { ForcePasswordChange } from "./force-password-change";

export default async function Dashboard() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: membership } = await supabase
    .from("memberships")
    .select("role, access_suspended, locations(id, name, city, code, is_active, timezone)")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!membership)
    return (
      <main className="login-panel">
        <div className="login-card">
          <h2>Akses belum diatur.</h2>
          <p className="footer-note">
            Akun Anda sudah berhasil masuk, tetapi belum diberikan akses ke
            Kawansela Operations. Hubungi Kawansela Master.
          </p>
        </div>
      </main>
    );

  const master = membership.role === "master";
  if (!master && membership.access_suspended) return <OperatorAccessBlocked />;
  if (user.user_metadata.must_change_password) return <ForcePasswordChange />;
  const location = Array.isArray(membership.locations)
    ? membership.locations[0]
    : membership.locations;
  if (!master && location && !location.is_active)
    return (
      <main className="login-panel">
        <div className="login-card">
          <h2>Lokasi tidak aktif.</h2>
          <p className="footer-note">
            Cart ini sudah dinonaktifkan. Hubungi Kawansela Master jika akses perlu dipulihkan.
          </p>
        </div>
      </main>
    );
  const guide = !master && location ? await supabase.from("operator_guide_status")
    .select("pending").eq("user_id", user.id)
    .abortSignal(AbortSignal.timeout(3_000)).maybeSingle() : null;
  const dashboard = (
    <StockActorProvider actorId={user.id}>
      <DashboardShell
        key={user.id}
        master={master}
        operatorGuidePending={guide?.error ? null : guide?.data?.pending === true}
        operatorId={master ? undefined : user.id}
        locationTimeZone={master ? undefined : location?.timezone}
        locationId={master ? null : (location?.id ?? null)}
        locationName={
          master ? "Kawansela Master" : (location?.name ?? "Lokasi Kawansela")
        }
        locationMeta={
          master
            ? "Standar pusat · seluruh jaringan"
            : `${location?.city ?? ""} · ${location?.code ?? ""}`
        }
      />
    </StockActorProvider>
  );
  return master ? dashboard : <OperatorAccessGuard userId={user.id}>{dashboard}</OperatorAccessGuard>;
}
