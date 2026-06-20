import { createClient } from "@/lib/supabase/server";
import { getRole, isTrusted } from "@/lib/membership";
import { NextResponse } from "next/server";

// Detects a URL/link anywhere in the text.
const URL_RE = /(https?:\/\/|www\.)\S+/i;

export async function GET() {
  const supabase = await createClient();

  const { data: posts, error } = await supabase
    .from("posts")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(posts);
}

export async function POST(request: Request) {
  const supabase = await createClient();

  try {
    const body = await request.json();

    // Link gating: only trusted members can post URLs/links.
    const hasLink = URL_RE.test(body.body || "");
    if (hasLink) {
      const role = await getRole(body.fid);
      if (!isTrusted(role)) {
        return NextResponse.json(
          { error: "Only trusted members can post links. Apply to join the crew." },
          { status: 403 }
        );
      }
    }

    const { data: post, error } = await supabase
      .from("posts")
      .insert({
        fid: body.fid,
        username: body.username,
        display_name: body.display_name,
        pfp_url: body.pfp_url,
        rank: body.rank || "SPAWN",
        tag: body.tag,
        body: body.body,
        has_image: body.has_image || false,
        image_type: body.image_type || null,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Award activity points (+3 per post) and bump last_active.
    if (body.fid) {
      await supabase.rpc("touch_member", {
        p_fid: body.fid,
        p_username: body.username || null,
        p_display_name: body.display_name || null,
        p_pfp_url: body.pfp_url || null,
        p_points_delta: 3,
      });
    }

    return NextResponse.json(post);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
