import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient();
  const { id } = await params;

  try {
    const body = await request.json();
    const increment = body.liked ? 1 : -1;

    // Fetch current likes, then update with the new value (clamped at 0)
    const { data: current, error: fetchError } = await supabase
      .from("posts")
      .select("likes")
      .eq("id", id)
      .single();

    if (fetchError || !current) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    const newLikes = Math.max(0, (current.likes || 0) + increment);

    const { data: updated, error: updateError } = await supabase
      .from("posts")
      .update({ likes: newLikes })
      .eq("id", id)
      .select("likes")
      .single();

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, likes: updated.likes });
  } catch (err) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
