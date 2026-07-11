import { createClient } from "@/lib/supabase/server";
import { getRole, isTrusted } from "@/lib/membership";
import { NextResponse } from "next/server";

// GET /api/showcase — all builds, newest first.
export async function GET() {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("showcase")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

// POST /api/showcase — trusted builders only.
export async function POST(request: Request) {
  const supabase = await createClient();

  try {
    const body = await request.json();
    const fid = Number(body.fid);

    const role = await getRole(fid);
    if (!isTrusted(role)) {
      return NextResponse.json(
        { error: "Only trusted builders can showcase builds. Apply to join the crew." },
        { status: 403 }
      );
    }

    const title = (body.title || "").trim();
    const url = (body.url || "").trim();
    if (!title || !url) {
      return NextResponse.json({ error: "title and url are required" }, { status: 400 });
    }
    // Require a real http(s) URL so the OG embed can render.
    let parsed: URL;
    try {
      parsed = new URL(url.startsWith("http") ? url : `https://${url}`);
    } catch {
      return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
    }

    const { data: build, error } = await supabase
      .from("showcase")
      .insert({
        fid,
        username: body.username,
        display_name: body.display_name,
        pfp_url: body.pfp_url,
        rank: body.rank || "SPAWN",
        title,
        url: parsed.toString(),
        description: (body.description || "").trim() || null,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Award activity points (+5 per showcased build) and bump last_active.
    await supabase.rpc("touch_member", {
      p_fid: fid,
      p_username: body.username || null,
      p_display_name: body.display_name || null,
      p_pfp_url: body.pfp_url || null,
      p_points_delta: 5,
    });

    return NextResponse.json(build);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
