import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("comments")
    .select("*")
    .eq("post_id", id)
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const body = await request.json();
  const supabase = await createClient();

  // Insert the comment
  const { data: comment, error: commentError } = await supabase
    .from("comments")
    .insert({
      post_id: id,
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

  // Update the comment count on the post
  const { error: updateError } = await supabase.rpc("increment_comments", {
    post_id: id,
  });

  // If RPC doesn't exist, try direct update
  if (updateError) {
    await supabase
      .from("posts")
      .update({ comments: supabase.rpc("increment", { x: 1 }) })
      .eq("id", id);
  }

  return NextResponse.json(comment);
}
