import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

// POST /api/showcase/:id/like
// Accepts { emoji, prev } for emoji reactions, or legacy { liked }.
// Stores a JSONB map of emoji -> count and keeps `likes` synced to the total.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient();
  const { id } = await params;

  try {
    const body = await request.json();

    const { data: current, error: fetchError } = await supabase
      .from("showcase")
      .select("reactions, likes")
      .eq("id", id)
      .single();

    if (fetchError || !current) {
      return NextResponse.json({ error: "Build not found" }, { status: 404 });
    }

    const reactions: Record<string, number> = { ...(current.reactions || {}) };

    if (typeof body.emoji !== "undefined" || typeof body.prev !== "undefined") {
      const prev: string | null = body.prev || null;
      const emoji: string | null = body.emoji || null;
      if (prev && reactions[prev]) reactions[prev] = Math.max(0, reactions[prev] - 1);
      if (emoji) reactions[emoji] = (reactions[emoji] || 0) + 1;
    } else {
      const inc = body.liked ? 1 : -1;
      reactions["🐸"] = Math.max(0, (reactions["🐸"] || 0) + inc);
    }

    for (const k of Object.keys(reactions)) {
      if (!reactions[k] || reactions[k] < 1) delete reactions[k];
    }
    const likes = Object.values(reactions).reduce((a, b) => a + b, 0);

    const { data: updated, error: updateError } = await supabase
      .from("showcase")
      .update({ reactions, likes })
      .eq("id", id)
      .select("reactions, likes")
      .single();

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, likes: updated.likes, reactions: updated.reactions });
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
