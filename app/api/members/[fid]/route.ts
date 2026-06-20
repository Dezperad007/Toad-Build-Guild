import { createClient } from "@/lib/supabase/server";
import { getRole, ARCHITECT_FID, type Role } from "@/lib/membership";
import { NextResponse } from "next/server";

const ASSIGNABLE: Role[] = ["council", "member", "guest"];

// PATCH /api/members/:fid  { actorFid, role }
// Architect-only: set anyone's role (appoint council, promote, or remove to guest).
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ fid: string }> }
) {
  const { fid } = await params;
  const supabase = await createClient();

  try {
    const body = await request.json();
    const actorRole = await getRole(Number(body.actorFid));
    if (actorRole !== "architect") {
      return NextResponse.json({ error: "architect only" }, { status: 403 });
    }
    if (Number(fid) === ARCHITECT_FID) {
      return NextResponse.json({ error: "cannot change the architect" }, { status: 400 });
    }
    if (!ASSIGNABLE.includes(body.role)) {
      return NextResponse.json({ error: "invalid role" }, { status: 400 });
    }

    const { data, error } = await supabase
      .from("members")
      .update({ role: body.role })
      .eq("fid", fid)
      .select()
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}

// DELETE /api/members/:fid  { actorFid }
// Architect-only: remove a member entirely (demote to guest).
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ fid: string }> }
) {
  const { fid } = await params;
  const supabase = await createClient();

  try {
    const body = await request.json().catch(() => ({}));
    const actorRole = await getRole(Number(body.actorFid));
    if (actorRole !== "architect") {
      return NextResponse.json({ error: "architect only" }, { status: 403 });
    }
    if (Number(fid) === ARCHITECT_FID) {
      return NextResponse.json({ error: "cannot remove the architect" }, { status: 400 });
    }

    // Demote to guest rather than deleting the row (keeps their identity/history).
    const { error } = await supabase
      .from("members")
      .update({ role: "guest" })
      .eq("fid", fid);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
