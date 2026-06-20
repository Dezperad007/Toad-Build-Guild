import { createClient } from "@/lib/supabase/server";
import { getRole } from "@/lib/membership";
import { NextResponse } from "next/server";

// GET /api/members?fid=123
// Returns the full crew (council + members) plus the caller's own membership.
// Applies lazy rank decay on every read so inactive ranks fall over time.
export async function GET(request: Request) {
  const supabase = await createClient();
  const { searchParams } = new URL(request.url);
  const fid = searchParams.get("fid");

  // Lazy decay — recompute ranks based on inactivity before reading.
  await supabase.rpc("decay_ranks");

  const { data: members, error } = await supabase
    .from("members")
    .select("*")
    .order("points", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let me = null;
  if (fid) {
    me = members?.find((m) => Number(m.fid) === Number(fid)) || null;
  }

  return NextResponse.json({ members: members || [], me });
}

// POST /api/members  { fid, username, display_name, pfp_url }
// Upserts the caller's identity + bumps last_active. Called on app open.
export async function POST(request: Request) {
  const supabase = await createClient();
  try {
    const body = await request.json();
    if (!body.fid) {
      return NextResponse.json({ error: "fid required" }, { status: 400 });
    }

    await supabase.rpc("touch_member", {
      p_fid: body.fid,
      p_username: body.username || null,
      p_display_name: body.display_name || null,
      p_pfp_url: body.pfp_url || null,
      p_points_delta: 0,
    });

    const role = await getRole(body.fid);
    const { data: me } = await supabase
      .from("members")
      .select("*")
      .eq("fid", body.fid)
      .maybeSingle();

    return NextResponse.json({ me, role });
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
