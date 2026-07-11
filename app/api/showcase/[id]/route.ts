import { createClient } from "@/lib/supabase/server";
import { getRole } from "@/lib/membership";
import { NextResponse } from "next/server";

// DELETE /api/showcase/:id  { actorFid }
// The build's creator can remove it; the Architect can remove any.
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  try {
    const body = await request.json().catch(() => ({}));
    const actorFid = Number(body.actorFid);

    const { data: build } = await supabase
      .from("showcase")
      .select("fid")
      .eq("id", id)
      .maybeSingle();
    if (!build) {
      return NextResponse.json({ error: "build not found" }, { status: 404 });
    }

    const role = await getRole(actorFid);
    const isCreator = Number(build.fid) === actorFid;
    if (!isCreator && role !== "architect") {
      return NextResponse.json({ error: "not authorized" }, { status: 403 });
    }

    const { error } = await supabase.from("showcase").delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
