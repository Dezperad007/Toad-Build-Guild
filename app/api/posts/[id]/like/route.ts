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
    
    const { data: post, error } = await supabase
      .from("posts")
      .update({ likes: supabase.rpc ? undefined : increment })
      .eq("id", id)
      .select()
      .single();

    // Use raw SQL for increment
    const { error: rpcError } = await supabase.rpc("increment_likes", {
      post_id: id,
      amount: increment,
    });

    if (error || rpcError) {
      // Fallback: fetch current and update
      const { data: current } = await supabase
        .from("posts")
        .select("likes")
        .eq("id", id)
        .single();
      
      if (current) {
        await supabase
          .from("posts")
          .update({ likes: Math.max(0, (current.likes || 0) + increment) })
          .eq("id", id);
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
