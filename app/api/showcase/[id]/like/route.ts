import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

// POST /api/showcase/:id/like  { liked: boolean }
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient();
  const { id } = await params;

  try {
    const body = await request.json();
    const increment = body.liked ? 1 : -1;

    const { data: current, error: fetchError } = await supabase
      .from("showcase")
      .select("likes")
      .eq("id", id)
      .single();

    if (fetchError || !current) {
      return NextResponse.json({ error: "Build not found" }, { status: 404 });
    }

    const newLikes = Math.max(0, (current.likes || 0) + increment);

    const { data: updated, error: updateError } = await supabase
      .from("showcase")
      .update({ likes: newLikes })
      .eq("id", id)
      .select("likes")
      .single();

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, likes: updated.likes });
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
