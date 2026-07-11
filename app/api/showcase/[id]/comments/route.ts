import { createClient } from "@/lib/supabase/server";
import { getRole } from "@/lib/membership";
import { NextResponse } from "next/server";

// GET /api/showcase/:id/comments — oldest first.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("showcase_comments")
    .select("*")
    .eq("showcase_id", id)
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

// POST /api/showcase/:id/comments — anyone with an identity can comment.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const body = await request.json();
  const supabase = await createClient();

  const { data: comment, error: commentError } = await supabase
    .from("showcase_comments")
    .insert({
      showcase_id: id,
      fid: body.fid || 0,
      username: body.username || "anonymous",
      display_name: body.display_name || "Builder",
      pfp_url: body.pfp_url,
      rank: body.rank || "SPAWN",
      body: body.body,
    })
    .select()
    .single();

  if (commentError) {
    return NextResponse.json({ error: commentError.message }, { status: 500 });
  }

  // Bump the comment count on the build.
  const { data: current } = await supabase
    .from("showcase")
    .select("comments")
    .eq("id", id)
    .single();
  if (current) {
    await supabase
      .from("showcase")
      .update({ comments: (current.comments || 0) + 1 })
      .eq("id", id);
  }

  // Award activity points (+1 per comment) and bump last_active.
  if (body.fid) {
    await supabase.rpc("touch_member", {
      p_fid: body.fid,
      p_username: body.username || null,
      p_display_name: body.display_name || null,
      p_pfp_url: body.pfp_url || null,
      p_points_delta: 1,
    });
  }

  return NextResponse.json(comment);
}

// DELETE /api/showcase/:id/comments?commentId=...  { actorFid }
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { searchParams } = new URL(request.url);
  const commentId = searchParams.get("commentId");

  if (!commentId) {
    return NextResponse.json({ error: "commentId required" }, { status: 400 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const actorFid = Number(body.actorFid);

    const { data: comment } = await supabase
      .from("showcase_comments")
      .select("fid")
      .eq("id", commentId)
      .maybeSingle();
    if (!comment) {
      return NextResponse.json({ error: "comment not found" }, { status: 404 });
    }

    const role = await getRole(actorFid);
    const isAuthor = Number(comment.fid) === actorFid;
    if (!isAuthor && role !== "architect") {
      return NextResponse.json({ error: "not authorized" }, { status: 403 });
    }

    const { error } = await supabase
      .from("showcase_comments")
      .delete()
      .eq("id", commentId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const { data: current } = await supabase
      .from("showcase")
      .select("comments")
      .eq("id", id)
      .single();
    if (current) {
      await supabase
        .from("showcase")
        .update({ comments: Math.max((current.comments || 0) - 1, 0) })
        .eq("id", id);
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
