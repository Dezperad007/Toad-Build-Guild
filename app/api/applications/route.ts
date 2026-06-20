import { createClient } from "@/lib/supabase/server";
import { APPROVALS_NEEDED } from "@/lib/membership";
import { NextResponse } from "next/server";

// GET /api/applications  -> pending applications with their current approval counts
export async function GET() {
  const supabase = await createClient();

  const { data: apps, error } = await supabase
    .from("applications")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Attach approver fids for each application.
  const ids = (apps || []).map((a) => a.id);
  let approvalsByApp: Record<string, number[]> = {};
  if (ids.length > 0) {
    const { data: approvals } = await supabase
      .from("approvals")
      .select("application_id, approver_fid")
      .in("application_id", ids);
    for (const ap of approvals || []) {
      (approvalsByApp[ap.application_id] ||= []).push(Number(ap.approver_fid));
    }
  }

  const result = (apps || []).map((a) => ({
    ...a,
    approver_fids: approvalsByApp[a.id] || [],
    approval_count: (approvalsByApp[a.id] || []).length,
    approvals_needed: APPROVALS_NEEDED,
  }));

  return NextResponse.json(result);
}

// POST /api/applications  { fid, username, display_name, pfp_url, pitch }
// A guest applies to become a trusted member.
export async function POST(request: Request) {
  const supabase = await createClient();
  try {
    const body = await request.json();
    if (!body.fid) {
      return NextResponse.json({ error: "fid required" }, { status: 400 });
    }

    // Already trusted? No need to apply.
    const { data: existing } = await supabase
      .from("members")
      .select("role")
      .eq("fid", body.fid)
      .maybeSingle();
    if (existing && ["architect", "council", "member"].includes(existing.role)) {
      return NextResponse.json({ error: "already a member" }, { status: 409 });
    }

    // Ensure identity exists / is fresh.
    await supabase.rpc("touch_member", {
      p_fid: body.fid,
      p_username: body.username || null,
      p_display_name: body.display_name || null,
      p_pfp_url: body.pfp_url || null,
      p_points_delta: 0,
    });

    const { data: app, error } = await supabase
      .from("applications")
      .insert({
        fid: body.fid,
        username: body.username || null,
        display_name: body.display_name || null,
        pfp_url: body.pfp_url || null,
        pitch: body.pitch || null,
        status: "pending",
      })
      .select()
      .single();

    if (error) {
      // Unique partial index violation -> already has a pending application.
      if (error.code === "23505") {
        return NextResponse.json({ error: "application already pending" }, { status: 409 });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(app);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
