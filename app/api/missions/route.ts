import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

// GET /api/missions — list all missions (newest first).
export async function GET() {
  const supabase = await createClient();

  const { data: missions, error } = await supabase
    .from("missions")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(missions);
}

// POST /api/missions — create a mission tied to its creator.
export async function POST(request: Request) {
  const supabase = await createClient();

  try {
    const body = await request.json();
    if (!body.title || !String(body.title).trim()) {
      return NextResponse.json({ error: "title is required" }, { status: 400 });
    }

    const { data: mission, error } = await supabase
      .from("missions")
      .insert({
        title: String(body.title).trim(),
        project: body.project || null,
        assignee: body.assignee || null,
        priority: body.priority || "med",
        creator_fid: body.creator_fid ?? null,
        creator_name: body.creator_name || null,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(mission);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}
