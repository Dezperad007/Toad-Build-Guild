import { createClient } from "@/lib/supabase/server";

export const ARCHITECT_FID = 901823;
export const APPROVALS_NEEDED = 3;

export type Role = "architect" | "council" | "member" | "guest";

// Fetch a member's role straight from the database (never trust the client).
export async function getRole(fid: number | null | undefined): Promise<Role> {
  if (!fid) return "guest";
  if (Number(fid) === ARCHITECT_FID) return "architect";
  const supabase = await createClient();
  const { data } = await supabase
    .from("members")
    .select("role")
    .eq("fid", fid)
    .maybeSingle();
  return (data?.role as Role) || "guest";
}

// Council or Architect can vet applicants and moderate.
export function canVet(role: Role): boolean {
  return role === "architect" || role === "council";
}

// Trusted members (member/council/architect) get link-posting + rooms.
export function isTrusted(role: Role): boolean {
  return role === "architect" || role === "council" || role === "member";
}
