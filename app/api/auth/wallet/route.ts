import { createClient } from "@/lib/supabase/server";
import { getRole } from "@/lib/membership";
import { NextResponse } from "next/server";
import { createPublicClient, http, keccak256, toBytes } from "viem";
import { base, mainnet } from "viem/chains";

// Sign-In with Ethereum for web visitors (outside Farcaster / Base app).
// GET  -> issues a message to sign (stateless: freshness is embedded).
// POST -> verifies the signature, upserts the member, returns identity.

// Verify on Base so Coinbase Smart Wallet (ERC-1271/6492) signatures work,
// in addition to regular EOA wallets like MetaMask.
const baseClient = createPublicClient({ chain: base, transport: http() });
// ENS reverse lookup lives on mainnet.
const mainnetClient = createPublicClient({ chain: mainnet, transport: http() });

const STATEMENT = "Sign in to Toad Build Guild";
const MAX_AGE_MS = 10 * 60 * 1000; // signed message valid for 10 minutes

function buildMessage(address: string, issuedAt: string, nonce: string) {
  return `${STATEMENT}\n\nWallet: ${address}\nIssued At: ${issuedAt}\nNonce: ${nonce}`;
}

// Deterministic synthetic fid for wallet users, far above real Farcaster
// fid ranges so it can never collide with a real account.
function walletFid(address: string): number {
  const hash = keccak256(toBytes(address.toLowerCase()));
  // Use 6 bytes of the hash -> up to ~2.8e14; offset into a reserved range.
  const n = Number.parseInt(hash.slice(2, 14), 16);
  return 3_000_000_000 + (n % 1_000_000_000);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const address = searchParams.get("address");
  if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
    return NextResponse.json({ error: "valid address required" }, { status: 400 });
  }
  const issuedAt = new Date().toISOString();
  const nonce = Math.random().toString(36).slice(2, 12);
  return NextResponse.json({ message: buildMessage(address, issuedAt, nonce), issuedAt, nonce });
}

export async function POST(request: Request) {
  try {
    const { address, message, signature } = await request.json();
    if (!address || !message || !signature || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
      return NextResponse.json({ error: "address, message, signature required" }, { status: 400 });
    }

    // The message must be one we issued: right statement, right wallet.
    if (!message.startsWith(STATEMENT) || !message.includes(`Wallet: ${address}`)) {
      return NextResponse.json({ error: "malformed message" }, { status: 400 });
    }

    // Freshness: reject signatures older than MAX_AGE_MS.
    const issuedMatch = message.match(/Issued At: ([^\n]+)/);
    const issuedAt = issuedMatch ? Date.parse(issuedMatch[1]) : Number.NaN;
    if (Number.isNaN(issuedAt) || Date.now() - issuedAt > MAX_AGE_MS) {
      return NextResponse.json({ error: "message expired, please try again" }, { status: 400 });
    }

    // Verify the signature. publicClient.verifyMessage supports EOAs and
    // smart wallets (ERC-1271 + ERC-6492 pre-deploy) on Base.
    const valid = await baseClient.verifyMessage({
      address: address as `0x${string}`,
      message,
      signature: signature as `0x${string}`,
    });
    if (!valid) {
      return NextResponse.json({ error: "invalid signature" }, { status: 401 });
    }

    // Best-effort ENS reverse lookup for a friendly display name.
    let ensName: string | null = null;
    try {
      ensName = await Promise.race([
        mainnetClient.getEnsName({ address: address as `0x${string}` }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
      ]);
    } catch {
      ensName = null;
    }

    const short = `${address.slice(0, 6)}…${address.slice(-4)}`;
    const username = ensName || short;
    const displayName = ensName || short;
    const fid = walletFid(address);

    const supabase = await createClient();
    await supabase.rpc("touch_member", {
      p_fid: fid,
      p_username: username,
      p_display_name: displayName,
      p_pfp_url: null,
      p_points_delta: 0,
    });
    // Attach the wallet address to the member row.
    await supabase.from("members").update({ wallet_address: address.toLowerCase() }).eq("fid", fid);

    const role = await getRole(fid);
    const { data: me } = await supabase.from("members").select("*").eq("fid", fid).maybeSingle();

    return NextResponse.json({ fid, username, display_name: displayName, address, role, me });
  } catch (e) {
    console.log("[v0] wallet auth error:", e);
    return NextResponse.json({ error: "verification failed" }, { status: 500 });
  }
}
