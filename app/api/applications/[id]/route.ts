import { createClient } from "@/lib/supabase/server";
import { getRole, canVet, APPROVALS_NEEDED } from "@/lib/membership";
import { NextResponse } from "next/server";

// POST /api/applications/:id  { approverFid, action: 'approve' | 'reject' }
// Council/Architect vet an applicant. 3 distinct approvals (or 1 from the
// Architect) promotes the applicant to a trusted member.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  try {
    const body = await request.json();
    const approverFid = Number(body.approverFid);
    const action = body.action;

    // Authorize: only council/architect may vet.
    const role = await getRole(approverFid);
    if (!canVet(role)) {
      return NextResponse.json({ error: "not authorized" }, { status: 403 });
    }

    const { data: app } = await supabase
      .from("applications")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (!app || app.status !== "pending") {
      return NextResponse.json({ error: "application not found" }, { status: 404 });
    }

    if (action === "reject") {
      await supabase.from("applications").update({ status: "rejected" }).eq("id", id);
      return NextResponse.json({ status: "rejected" });
    }

    // Record this approver's vote (idempotent via unique constraint).
    await supabase
      .from("approvals")
      .upsert(
        { application_id: id, approver_fid: approverFid },
        { onConflict: "application_id,approver_fid" }
      );

    // Count distinct approvals.
    const { count } = await supabase
      .from("approvals")
      .select("*", { count: "exact", head: true })
      .eq("application_id", id);

    const approvals = count || 0;
    const promote = role === "architect" || approvals >= APPROVALS_NEEDED;

    if (promote) {
      // Promote to trusted member (keep existing role if already council/architect).
      await supabase
        .from("members")
        .update({ role: "member" })
        .eq("fid", app.fid)
        .not("role", "in", "(architect,council)");
      await supabase.from("applications").update({ status: "approved" }).eq("id", id);
      return NextResponse.json({ status: "approved", approvals });
    }

    return NextResponse.json({ status: "pending", approvals, approvals_needed: APPROVALS_NEEDED });
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
