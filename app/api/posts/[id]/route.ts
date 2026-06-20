import { createClient } from "@/lib/supabase/server";
import { getRole } from "@/lib/membership";
import { NextResponse } from "next/server";

// DELETE /api/posts/:id  { actorFid }
// The post's author can delete their own post; the Architect can delete any post.
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  try {
    const body = await request.json().catch(() => ({}));
    const actorFid = Number(body.actorFid);

    const { data: post } = await supabase
      .from("posts")
      .select("fid")
      .eq("id", id)
      .maybeSingle();
    if (!post) {
      return NextResponse.json({ error: "post not found" }, { status: 404 });
    }

    const role = await getRole(actorFid);
    const isAuthor = Number(post.fid) === actorFid;
    if (!isAuthor && role !== "architect") {
      return NextResponse.json({ error: "not authorized" }, { status: 403 });
    }

    const { error } = await supabase.from("posts").delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
