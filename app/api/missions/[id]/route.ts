import { createClient } from "@/lib/supabase/server";
import { getRole, isTrusted } from "@/lib/membership";
import { NextResponse } from "next/server";

// The Toad Overseer is the guild's automated herald. It posts completion
// announcements to the feed on behalf of the guild (reserved fid 0).
const OVERSEER = {
  fid: -1, // reserved system id (real fids are positive; web guests are 0)
  username: "toadoverseer",
  display_name: "Toad Overseer",
  pfp_url: null as string | null,
  rank: "ARCH",
};

// PATCH /api/missions/:id  { actorFid, actorName?, done }
// Toggle completion. Completing a mission auto-announces it to the feed via
// the Toad Overseer and marks the mission off — once (guarded by `announced`).
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  try {
    const body = await request.json().catch(() => ({}));
    const actorFid = body.actorFid ?? null;
    const actorName = body.actorName || null;
    const done = !!body.done;

    const { data: mission } = await supabase
      .from("missions")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (!mission) {
      return NextResponse.json({ error: "mission not found" }, { status: 404 });
    }

    // Permission rules:
    // - Checking a mission off (done=true) is for trusted toads only
    //   (member / council / architect). Guests cannot mark work complete.
    // - Reopening (done=false) is reserved for the mission's creator (the
    //   builder who posted it) or the Architect — they close out the board.
    const role = await getRole(actorFid);
    const isCreator = Number(mission.creator_fid) === Number(actorFid);
    if (done && !isTrusted(role)) {
      return NextResponse.json(
        { error: "Only trusted toads can check off missions" },
        { status: 403 }
      );
    }
    if (!done && !isCreator && role !== "architect") {
      return NextResponse.json(
        { error: "Only the mission's creator can reopen it" },
        { status: 403 }
      );
    }

    const update: Record<string, unknown> = { done };
    if (done) {
      update.completed_by_fid = actorFid;
      update.completed_by_name = actorName;
      update.completed_at = new Date().toISOString();
    } else {
      update.completed_by_fid = null;
      update.completed_by_name = null;
      update.completed_at = null;
    }

    const { data: updated, error } = await supabase
      .from("missions")
      .update(update)
      .eq("id", id)
      .select()
      .single();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Auto-announce completion to the feed, exactly once per mission.
    if (done && !mission.announced) {
      const who = actorName || "A toad builder";
      const projectTxt = mission.project ? ` for ${mission.project}` : "";
      const overseerBody = `Mission complete! "${mission.title}"${projectTxt} was shipped by ${who}. The board is updated. Keep building, toads.`;

      const { error: postErr } = await supabase.from("posts").insert({
        fid: OVERSEER.fid,
        username: OVERSEER.username,
        display_name: OVERSEER.display_name,
        pfp_url: OVERSEER.pfp_url,
        rank: OVERSEER.rank,
        tag: "build",
        body: overseerBody,
      });

      if (!postErr) {
        await supabase.from("missions").update({ announced: true }).eq("id", id);
        updated.announced = true;
      }

      // Reward the toad who completed the mission (+5 points).
      if (actorFid) {
        await supabase.rpc("touch_member", {
          p_fid: actorFid,
          p_username: null,
          p_display_name: actorName,
          p_pfp_url: null,
          p_points_delta: 5,
        });
      }
    }

    return NextResponse.json(updated);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}

// DELETE /api/missions/:id  { actorFid }
// The mission's creator can delete their own; the Architect can delete any.
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  try {
    const body = await request.json().catch(() => ({}));
    const actorFid = Number(body.actorFid);

    const { data: mission } = await supabase
      .from("missions")
      .select("creator_fid")
      .eq("id", id)
      .maybeSingle();
    if (!mission) {
      return NextResponse.json({ error: "mission not found" }, { status: 404 });
    }

    const role = await getRole(actorFid);
    const isOwner = Number(mission.creator_fid) === actorFid;
    if (!isOwner && role !== "architect") {
      return NextResponse.json({ error: "not authorized" }, { status: 403 });
    }

    const { error } = await supabase.from("missions").delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
