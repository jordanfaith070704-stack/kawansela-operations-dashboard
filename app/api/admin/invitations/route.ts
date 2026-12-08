import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function POST(request: NextRequest) {
  const session = await createClient();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { data: membership } = await session
    .from("memberships")
    .select("role")
    .eq("user_id", user.id)
    .eq("role", "master")
    .maybeSingle();
  if (!membership)
    return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const actorId = user.id;
  const payload: unknown = await request.json().catch(() => null);
  const body = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const displayName =
    typeof body.displayName === "string" ? body.displayName.trim() : null;
  const locationId =
    typeof body.locationId === "string" ? body.locationId : null;
  const role =
    body.role === "location_manager" ? "location_manager" : "operator";
  const temporaryPassword =
    typeof body.temporaryPassword === "string" ? body.temporaryPassword : "";
  const mode = body.mode === "create" ? "create" : "invite";
  if (!email || !locationId)
    return NextResponse.json(
      { error: "email_and_location_required" },
      { status: 400 },
    );
  if (!uuid.test(locationId) || email.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(email) ||
    (mode === "create" && !displayName) || (displayName && ([...displayName].length > 120 || /[\u0000-\u001f\u007f]/.test(displayName)))) {
    return NextResponse.json({ error: "invalid_account_details" }, { status: 400 });
  }
  if (mode === "create" && temporaryPassword.length < 12)
    return NextResponse.json(
      { error: "temporary_password_too_short" },
      { status: 400 },
    );

  try {
    const admin = createAdminClient();
    const { data: location, error: locationError } = await admin.from("locations")
      .select("id,code,name")
      .eq("id", locationId).eq("is_active", true).is("archived_at", null).maybeSingle();
    if (locationError) return NextResponse.json({ error: "locations_unavailable" }, { status: 503 });
    if (!location) return NextResponse.json({ error: "location_unavailable" }, { status: 409 });

    const account =
      mode === "create"
        ? await admin.auth.admin.createUser({
            email,
            password: temporaryPassword,
            email_confirm: true,
            user_metadata: {
              display_name: displayName,
              must_change_password: true,
            },
          })
        : await admin.auth.admin.inviteUserByEmail(email, {
            data: { display_name: displayName },
          });
    if (account.error || !account.data.user) {
      const code = account.error?.code;
      if (code === "email_exists" || code === "user_already_exists") {
        return NextResponse.json({ error: "email_already_registered" }, { status: 409 });
      }
      if (code === "weak_password") return NextResponse.json({ error: "weak_password" }, { status: 400 });
      return NextResponse.json({ error: mode === "create" ? "account_creation_failed" : "invite_failed" }, { status: 400 });
    }
    const createdUser = account.data.user;
    const { data: assigned, error: assignmentError } = await admin.from("memberships").insert({
      user_id: createdUser.id,
      location_id: locationId,
      role,
      display_name: displayName,
    }).select("id").single();
    let membershipId = assigned?.id;
    if (assignmentError || !membershipId) {
      const { data: existing, error: lookupError } = await admin.from("memberships").select("id")
        .eq("user_id", createdUser.id).eq("location_id", locationId).eq("role", role).maybeSingle();
      if (!existing && assignmentError?.code?.startsWith("23") && !lookupError) {
        const { error: cleanupError } = await admin.auth.admin.deleteUser(createdUser.id);
        if (!cleanupError) return NextResponse.json({ error: "assignment_failed" }, { status: 500 });
      }
      if (!existing) return NextResponse.json({ error: "account_creation_unconfirmed" }, { status: 503 });
      membershipId = existing.id;
    }
    await admin.from("audit_logs").insert({
      location_id: locationId,
      actor_id: actorId,
      action: mode === "create" ? "CREATE_OPERATOR" : "INVITE_OPERATOR",
      entity_type: "memberships",
      entity_id: membershipId,
      after_data: { role },
    });
    return NextResponse.json({
      created: mode === "create",
      invited: mode === "invite",
      account: {
        id: membershipId, userId: createdUser.id, email,
        displayName: displayName ?? "Tanpa nama", storedDisplayName: displayName,
        locationId, location, role, accessSuspended: false, accessVersion: 0, lastSignInAt: null, mustChangePassword: mode === "create",
      },
    }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "admin_invites_not_configured" },
      { status: 503 },
    );
  }
}
