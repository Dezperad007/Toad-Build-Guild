import { useState, useEffect, useRef } from "react";
import useSWRImmutable from "swr/immutable";
import { sdk } from "@farcaster/miniapp-sdk";
import WalletConnect, { loadWalletSession, clearWalletSession } from "./wallet-connect";

const THEMES = {
  dark:  { label:"Dark",    icon:"🌑", bg:"#080c10", surface:"#0f1418", surface2:"#141c22", border:"#1e2e3a", accent:"#5ab4ff", accent2:"#3ae0ff", accent3:"#a0d8ff", muted:"#3a4e5a", text:"#c0d8e8", text2:"#78909a", danger:"#ff4a3a", gold:"#ffd700", purple:"#a855f7", green:"#3aff8a" },
  light: { label:"Light",   icon:"☀️", bg:"#f0f4f8", surface:"#ffffff", surface2:"#e8edf2", border:"#c8d4de", accent:"#2a7abf", accent2:"#1a9abf", accent3:"#4a8abf", muted:"#8aa0b0", text:"#1a2a38", text2:"#5a7080", danger:"#d93020", gold:"#c89000", purple:"#7a35c7", green:"#1a9040" },
  pink:  { label:"Blossom", icon:"🌸", bg:"#fdf0f5", surface:"#ffffff", surface2:"#fce4ef", border:"#f0c0d8", accent:"#d0508a", accent2:"#e0609a", accent3:"#c04070", muted:"#d090b0", text:"#3a1428", text2:"#a06080", danger:"#d02040", gold:"#c07000", purple:"#8030b0", green:"#307040" },
  blue:  { label:"Frost",   icon:"🧊", bg:"#eef4fc", surface:"#ffffff", surface2:"#ddeaf8", border:"#b8d0ec", accent:"#2060c0", accent2:"#1080d0", accent3:"#3070b0", muted:"#90aad0", text:"#0a1e38", text2:"#4a6880", danger:"#c03030", gold:"#a07000", purple:"#6030a0", green:"#206040" },
};

const AVATARS = ["🐸","🦎","🌿","🔮","🐛","🦊","🐺","🦁","🐉","🦋","🌊","⚡","🔥","💎","🛸"];
const RANKS = ["ARCH","DEV","SPAWN"];
const EMOJI_REACTIONS = ["🐸","🔥","👀","💯","🎨","⚡","🛠️","❤️"];

// ── MEMBERSHIP / PERMISSIONS ──────────────────────────────────
// Roles: 'architect' (you) | 'council' | 'member' | 'guest'
// Trusted = council, member, or architect. Only trusted toads can post
// links/URLs and enter voice/video rooms.
const TRUSTED_ROLES = ["architect", "council", "member"];
const isTrusted = (role) => TRUSTED_ROLES.includes(role);
const isArchitect = (role) => role === "architect";

// Render text with URLs as tappable links. Only trusted members can post
// links (gated at compose time), so anything that got through is legit.
const LINK_RE = /(https?:\/\/[^\s<>"]+|www\.[^\s<>"]+)/g;
function Linkify({ text }) {
  if (!text) return null;
  // Note: split (unlike .test) is stateless with a /g regex — no lastIndex bugs.
  const parts = text.split(LINK_RE);
  if (parts.length === 1) return text;
  return parts.map((part, i) => {
    if (!part) return null;
    if (/^(https?:\/\/|www\.)/.test(part)) {
      const href = part.startsWith("www.") ? `https://${part}` : part;
      return (
        <a
          key={i}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          style={{ color: "var(--accent)", textDecoration: "underline", textUnderlineOffset: 2, wordBreak: "break-all" }}
        >
          {part}
        </a>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

// Emoji palette for reactions across the app (feed + showcase).
const REACTION_EMOJIS = ["🐸", "🔥", "❤️", "❤️‍🔥", "👍", "🤝", "😁", "🫡", "🎮", "🌀", "🔺", "🍃", "▶️"];

// Reusable reaction bar with an emoji picker. Self-contained: it tracks the
// current user's chosen emoji in localStorage (keyed by `storageKey`) and
// optimistically updates counts, then reconciles with the server response.
// `reactions` is a { emoji: count } map; `apiBase` is e.g. "/api/posts".
function ReactionBar({ id, apiBase, reactions: initial, storageKey }) {
  const [reactions, setReactions] = useState(initial || {});
  const [mine, setMine] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const barRef = useRef(null);

  useEffect(() => { setReactions(initial || {}); }, [initial]);

  useEffect(() => {
    try {
      const map = JSON.parse(localStorage.getItem(storageKey) || "{}");
      setMine(map[id] || null);
    } catch {}
  }, [id, storageKey]);

  useEffect(() => {
    if (!pickerOpen) return;
    const close = (e) => { if (barRef.current && !barRef.current.contains(e.target)) setPickerOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("touchstart", close); };
  }, [pickerOpen]);

  const react = async (emoji) => {
    const prev = mine;
    const next = prev === emoji ? null : emoji; // tapping your current one removes it
    setPickerOpen(false);

    // Optimistic update.
    setReactions((r) => {
      const c = { ...r };
      if (prev && c[prev]) c[prev] = Math.max(0, c[prev] - 1);
      if (next) c[next] = (c[next] || 0) + 1;
      for (const k of Object.keys(c)) if (!c[k]) delete c[k];
      return c;
    });
    setMine(next);
    try {
      const map = JSON.parse(localStorage.getItem(storageKey) || "{}");
      if (next) map[id] = next; else delete map[id];
      localStorage.setItem(storageKey, JSON.stringify(map));
    } catch {}

    try {
      const res = await fetch(`${apiBase}/${id}/like`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emoji: next, prev }),
      });
      if (res.ok) {
        const d = await res.json();
        if (d.reactions) setReactions(d.reactions);
      }
    } catch (e) { console.log("[v0] Error reacting:", e); }
  };

  // Sort shown chips by count desc, keep only positive ones.
  const chips = Object.entries(reactions).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);

  return (
    <div ref={barRef} style={{ position: "relative", display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
      <button
        onClick={() => setPickerOpen((o) => !o)}
        title="React"
        style={{ display: "flex", alignItems: "center", gap: 3, background: "none", border: "1px solid var(--border)", borderRadius: 20, padding: "4px 9px", color: "var(--text2)", fontSize: 13, cursor: "pointer", lineHeight: 1 }}
      >
        <span style={{ fontSize: 14 }}>☺</span><span style={{ fontSize: 11 }}>+</span>
      </button>
      {chips.map(([emoji, n]) => (
        <button
          key={emoji}
          onClick={() => react(emoji)}
          style={{
            display: "flex", alignItems: "center", gap: 4, borderRadius: 20, padding: "4px 9px",
            fontSize: 13, cursor: "pointer", lineHeight: 1,
            background: mine === emoji ? "color-mix(in srgb, var(--accent) 22%, transparent)" : "var(--surface2)",
            border: `1px solid ${mine === emoji ? "var(--accent)" : "var(--border)"}`,
            color: mine === emoji ? "var(--accent)" : "var(--text)",
          }}
        >
          <span>{emoji}</span>
          <span style={{ fontSize: 11, fontFamily: "Space Mono,monospace" }}>{n}</span>
        </button>
      ))}

      {pickerOpen && (
        <div
          style={{
            position: "absolute", bottom: "calc(100% + 6px)", left: 0, zIndex: 70,
            display: "flex", flexWrap: "wrap", gap: 2, maxWidth: 236, padding: 6,
            background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12,
            boxShadow: "0 8px 24px rgba(0,0,0,.45)",
          }}
        >
          {REACTION_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              onClick={() => react(emoji)}
              style={{
                width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 17, borderRadius: 8, cursor: "pointer",
                background: mine === emoji ? "color-mix(in srgb, var(--accent) 22%, transparent)" : "none",
                border: `1px solid ${mine === emoji ? "var(--accent)" : "transparent"}`,
              }}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// First URL in a text body, if any — used to render an embed card.
const firstUrl = (text) => {
  const m = (text || "").match(/(https?:\/\/[^\s<>"]+|www\.[^\s<>"]+)/);
  return m ? (m[0].startsWith("www.") ? `https://${m[0]}` : m[0]) : null;
};

// Open a URL through the host SDK inside mini apps, new tab on web.
async function openExternal(url) {
  try {
    if (await sdk.isInMiniApp()) { await sdk.actions.openUrl(url); return; }
  } catch {}
  window.open(url, "_blank", "noopener,noreferrer");
}

// Bottom-sheet share menu: cast to Farcaster or post to X.
// `embedUrl` is what renders as the rich card in the cast / tweet.
function ShareMenu({ text, embedUrl, onClose }) {
  const [busy, setBusy] = useState(false);

  const shareFarcaster = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await sdk.isInMiniApp()) {
        if (sdk?.actions?.composeCast) {
          await sdk.actions.composeCast({ text, embeds: [embedUrl] });
          onClose();
          return;
        }
      }
    } catch (e) { console.log("[v0] composeCast failed:", e); }
    await openExternal(`https://warpcast.com/~/compose?text=${encodeURIComponent(text)}&embeds[]=${encodeURIComponent(embedUrl)}`);
    setBusy(false);
    onClose();
  };

  const shareX = async () => {
    await openExternal(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(embedUrl)}`);
    onClose();
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="smodal" onClick={(e) => e.stopPropagation()}>
        <div className="m-handle" />
        <div style={{ padding: "0 16px 16px" }}>
          <div style={{ fontFamily: "Bebas Neue,sans-serif", fontSize: 22, letterSpacing: 2, color: "var(--accent)", marginBottom: 4 }}>SHARE</div>
          <div style={{ fontSize: 12, color: "var(--text2)", marginBottom: 14, lineHeight: 1.45, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
            {text}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <button className="btn-p" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }} onClick={shareFarcaster} disabled={busy}>
              <svg width="16" height="16" viewBox="0 0 1000 1000" fill="currentColor" aria-hidden="true"><path d="M257 156h486v688h-71V529h-1c-8-87-81-155-171-155s-163 68-171 155h-1v315h-71V156z"/><path d="M129 293l29 98h24v355c-12 0-22 10-22 22v27h-4c-12 0-22 10-22 22v27h248v-27c0-12-10-22-22-22h-4v-27c0-12-10-22-22-22h-26V293H129zM663 746c-12 0-22 10-22 22v27h-4c-12 0-22 10-22 22v27h248v-27c0-12-10-22-22-22h-4v-27c0-12-10-22-22-22V391h24l29-98H637v453h26z"/></svg>
              {busy ? "OPENING..." : "CAST TO FARCASTER"}
            </button>
            <button className="btn-g" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "11px" }} onClick={shareX}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
              POST TO X
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const previewFetcher = (url) => fetch(url).then((r) => r.json());

// Rich OG embed card for links shared by trusted builders. Tapping it
// opens the site (via the host SDK inside mini apps, new tab on web).
function LinkEmbed({ url, variant = "full" }) {
  const { data } = useSWRImmutable(
  url ? `/api/link-preview?url=${encodeURIComponent(url)}` : null,
  previewFetcher
  );
  if (!data || (!data.title && !data.image)) return null;
  
  const open = async (e) => {
  e.stopPropagation();
  e.preventDefault();
  try {
  if (await sdk.isInMiniApp()) { await sdk.actions.openUrl(url); return; }
  } catch {}
  window.open(url, "_blank", "noopener,noreferrer");
  };
  
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch {}

  // Compact thumbnail: image-only hero for grid cards (showcase).
  if (variant === "thumb") {
    return (
      <div
        onClick={open}
        role="link"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter") open(e); }}
        style={{
          position: "relative", aspectRatio: "16 / 10", borderRadius: 10,
          overflow: "hidden", cursor: "pointer", background: "var(--surface2)",
          border: "1px solid var(--border)",
        }}
      >
        {data.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={data.image || "/placeholder.svg"}
            alt={data.title || host}
            loading="lazy"
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
            onError={(e) => { e.currentTarget.style.display = "none"; }}
          />
        ) : (
          <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28 }}>🕹️</div>
        )}
        <div style={{ position: "absolute", right: 6, bottom: 6, background: "rgba(0,0,0,.6)", color: "#fff", fontSize: 10, fontWeight: 700, padding: "3px 7px", borderRadius: 6, backdropFilter: "blur(4px)", display: "flex", alignItems: "center", gap: 4 }}>
          ▶ OPEN
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={open}
      role="link"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter") open(e); }}
      style={{
        marginTop: 10, border: "1px solid var(--border)", borderRadius: 10,
        overflow: "hidden", cursor: "pointer", background: "var(--surface2)",
      }}
    >
      {data.image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={data.image || "/placeholder.svg"}
          alt={data.title || host}
          loading="lazy"
          style={{ width: "100%", maxHeight: 180, objectFit: "cover", display: "block" }}
          onError={(e) => { e.currentTarget.style.display = "none"; }}
        />
      )}
      <div style={{ padding: "9px 12px" }}>
        {data.title && (
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", lineHeight: 1.35, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
            {data.title}
          </div>
        )}
        {data.description && (
          <div style={{ fontSize: 12, color: "var(--text2)", marginTop: 3, lineHeight: 1.4, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
            {data.description}
          </div>
        )}
        <div style={{ fontSize: 11, color: "var(--text3, var(--text2))", marginTop: 5, textTransform: "lowercase" }}>
          {host}
        </div>
      </div>
    </div>
  );
}
const canVet = (role) => role === "architect" || role === "council"; // can approve applicants
// Detect a URL/link anywhere in text
const containsLink = (text) => /(https?:\/\/|www\.|[a-z0-9-]+\.(com|org|net|io|xyz|app|dev|co|gg|eth|sol|me|ai|fun|link))/i.test(text || "");
const ROLE_LABEL = { architect: "ARCHITECT", council: "COUNCIL", member: "MEMBER", guest: "GUEST" };
const ROLE_CLASS = { architect: "role-arch", council: "role-council", member: "role-member", guest: "role-guest" };

// ── ENVIRONMENT / BASE MODE ───────────────────────────────────
// The app runs in 3 kinds of host: the Base app, a Farcaster client
// (e.g. Warpcast), or a plain web browser. We detect the host via the
// Mini App SDK so the app works everywhere.
const BASE_CLIENT_FID = 309857;       // Coinbase Wallet / Base app
const FARCASTER_CLIENT_FIDS = [9152]; // Warpcast / Farcaster
const ENV_LABEL = { base: "BASE", farcaster: "FARCASTER", miniapp: "MINI APP", web: "WEB" };
// Map a host clientFid to one of our environment keys.
function clientFidToEnv(clientFid) {
  if (clientFid === BASE_CLIENT_FID) return "base";
  if (FARCASTER_CLIENT_FIDS.includes(clientFid)) return "farcaster";
  return "miniapp";
}

function buildCss(t) {
  return `
@import url('https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&family=Bebas+Neue&family=DM+Sans:wght@400;500;600&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
:root{--bg:${t.bg};--surface:${t.surface};--surface2:${t.surface2};--border:${t.border};--accent:${t.accent};--accent2:${t.accent2};--accent3:${t.accent3};--muted:${t.muted};--text:${t.text};--text2:${t.text2};--danger:${t.danger};--gold:${t.gold};--purple:${t.purple};--green:${t.green}}
body{background:var(--bg);color:var(--text);font-family:'DM Sans',sans-serif;overscroll-behavior-y:none;-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%;text-size-adjust:100%}
.app{max-width:430px;margin:0 auto;min-height:100vh;min-height:100dvh;background:var(--bg)}
 .topbar{position:sticky;top:0;z-index:100;background:${t.bg}ee;backdrop-filter:blur(12px);border-bottom:1px solid var(--border);padding:max(12px,env(safe-area-inset-top)) 16px 12px;display:flex;align-items:center;justify-content:space-between}
.logo{font-family:'Bebas Neue',sans-serif;font-size:22px;letter-spacing:2px;color:var(--accent);display:flex;align-items:center;gap:8px}
.avatar-pill{display:flex;align-items:center;gap:6px;background:var(--surface2);border:1px solid var(--border);border-radius:20px;padding:4px 10px 4px 4px;cursor:pointer;transition:all .15s}
.avatar-pill:hover{border-color:var(--accent)}
.avatar-sm{width:28px;height:28px;border-radius:50%;background:linear-gradient(135deg,var(--accent),var(--accent2));display:flex;align-items:center;justify-content:center;font-size:15px;overflow:hidden}
 .bottomnav{position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:100%;max-width:430px;z-index:100;background:${t.bg}f5;backdrop-filter:blur(16px);border-top:1px solid var(--border);display:flex;padding:8px 0 max(16px,env(safe-area-inset-bottom))}
.nav-item{flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;padding:6px 4px;transition:all .2s;position:relative}
.nav-item .ni{font-size:20px;color:var(--muted);transition:all .2s;display:flex;align-items:center;justify-content:center}
.nav-item .nl{font-size:9px;letter-spacing:1px;font-family:'Space Mono',monospace;color:var(--muted);transition:all .2s}
.nav-item.active .ni,.nav-item.active .nl{color:var(--accent)}
.nav-item.active::after{content:'';position:absolute;bottom:-8px;left:50%;transform:translateX(-50%);width:4px;height:4px;border-radius:50%;background:var(--accent);box-shadow:0 0 8px var(--accent)}
.nbadge{position:absolute;top:3px;right:12px;min-width:16px;height:16px;background:var(--danger);border-radius:8px;font-size:9px;display:flex;align-items:center;justify-content:center;font-family:'Space Mono',monospace;color:#fff;font-weight:700;padding:0 3px}
.content{padding:16px;padding-bottom:90px}
.sec-hdr{font-family:'Space Mono',monospace;font-size:10px;letter-spacing:2px;color:var(--muted);text-transform:uppercase;margin-bottom:12px;display:flex;align-items:center;gap:8px}
.sec-hdr::after{content:'';flex:1;height:1px;background:var(--border)}
.ftabs{display:flex;gap:6px;margin-bottom:14px;overflow-x:auto;scrollbar-width:none}
.ftabs::-webkit-scrollbar{display:none}
.ftab{flex-shrink:0;padding:5px 12px;border-radius:20px;border:1px solid var(--border);font-size:11px;font-family:'Space Mono',monospace;color:var(--text2);cursor:pointer;transition:all .15s;background:none;letter-spacing:.5px}
.ftab.active{background:${t.accent}18;border-color:var(--accent);color:var(--accent)}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:10px;transition:all .2s}
.card:hover{border-color:var(--muted)}
.rank-chip{font-size:8px;font-family:'Space Mono',monospace;padding:1px 6px;border-radius:4px;letter-spacing:.5px;font-weight:700}
.r-arch{background:${t.gold}22;color:var(--gold);border:1px solid ${t.gold}44}
.r-dev{background:${t.purple}22;color:var(--purple);border:1px solid ${t.purple}44}
.r-spawn{background:${t.accent}18;color:var(--accent);border:1px solid ${t.accent}33}
.role-badge{font-size:8px;font-family:'Space Mono',monospace;padding:1px 6px;border-radius:4px;letter-spacing:.5px;font-weight:700}
.role-arch{background:${t.gold}22;color:var(--gold);border:1px solid ${t.gold}66}
.role-council{background:${t.purple}22;color:var(--purple);border:1px solid ${t.purple}55}
.role-member{background:${t.green}1a;color:var(--green);border:1px solid ${t.green}55}
.role-guest{background:${t.muted}18;color:var(--text2);border:1px solid var(--border)}
.locked-card{position:relative;text-align:center;padding:24px 18px;background:var(--surface);border:1px dashed var(--border);border-radius:12px}
.env-chip{font-size:8px;font-family:'Space Mono',monospace;padding:2px 7px;border-radius:5px;letter-spacing:.5px;font-weight:700;border:1px solid var(--border);color:var(--text2);background:var(--surface2);white-space:nowrap}
.env-base{color:#3d8bff;border-color:#3d8bff66;background:#3d8bff14}
.env-farcaster{color:var(--purple);border-color:var(--purple);background:${t.purple}14}
.env-miniapp{color:var(--accent);border-color:var(--accent)}
.bm-seg{display:flex;gap:6px}
.bm-opt{flex:1;padding:10px;border-radius:8px;border:1px solid var(--border);background:var(--surface2);color:var(--text2);font-family:'Space Mono',monospace;font-size:11px;letter-spacing:.5px;cursor:pointer;text-align:center}
.bm-opt.sel{border-color:var(--accent);color:var(--accent);background:${t.accent}14}
.tag{font-size:9px;font-family:'Space Mono',monospace;padding:2px 7px;border-radius:4px;letter-spacing:1px;border:1px solid var(--border)}
.tag-build{border-color:${t.accent2}55;color:var(--accent2);background:${t.accent2}0d}
.tag-idea{border-color:${t.accent3}55;color:var(--accent3);background:${t.accent3}0d}
.tag-game{border-color:${t.danger}55;color:var(--danger);background:${t.danger}0d}
.tag-bug{border-color:${t.danger}88;color:var(--danger)}
.tag-chat{border-color:${t.accent}55;color:var(--accent);background:${t.accent}0d}
.btn-p{background:var(--accent);color:#fff;border:none;border-radius:8px;padding:8px 18px;font-family:'Space Mono',monospace;font-size:11px;font-weight:700;letter-spacing:1px;cursor:pointer;width:100%;transition:all .15s}
.btn-p:hover{opacity:.88;transform:translateY(-1px)}
.btn-g{background:none;border:1px solid var(--border);border-radius:6px;padding:5px 10px;color:var(--text2);font-size:12px;cursor:pointer;transition:all .15s;font-family:'DM Sans',sans-serif}
.btn-g:hover{border-color:var(--accent);color:var(--accent)}
.btn-d{width:100%;background:${t.danger}18;border:1px solid var(--danger);color:var(--danger);border-radius:10px;padding:11px;font-family:'Space Mono',monospace;font-size:11px;letter-spacing:1px;cursor:pointer;transition:all .15s}
.btn-d:hover{background:var(--danger);color:#fff}
.xp-bar{height:3px;background:var(--border);border-radius:2px;margin-top:6px;overflow:hidden}
.xp-fill{height:100%;background:linear-gradient(90deg,var(--accent),var(--accent2));border-radius:2px}
.live-banner{background:linear-gradient(135deg,${t.surface},${t.surface2});border:1px solid ${t.accent}44;border-radius:12px;padding:14px;margin-bottom:12px}
.live-dot{display:inline-flex;align-items:center;gap:5px;font-size:10px;font-family:'Space Mono',monospace;color:var(--accent);letter-spacing:1px;margin-bottom:8px}
.live-dot::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--accent);animation:pulse 1.2s infinite}
@keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.8)}}
.overlay{position:fixed;inset:0;background:rgba(0,0,0,0.82);backdrop-filter:blur(4px);z-index:200;display:flex;flex-direction:column;justify-content:flex-end}
.modal{background:var(--surface);border-top:1px solid var(--border);border-radius:20px 20px 0 0;display:flex;flex-direction:column;height:92vh;height:92dvh;overflow:hidden;max-width:430px;width:100%;margin:0 auto}
.smodal{background:var(--surface);border-top:1px solid var(--border);border-radius:20px 20px 0 0;max-height:88vh;max-height:88dvh;overflow-y:auto;max-width:430px;width:100%;margin:0 auto;padding-bottom:24px}
.m-handle{width:36px;height:4px;background:var(--border);border-radius:2px;margin:14px auto 10px;flex-shrink:0}
.rtabs{display:flex;border-bottom:1px solid var(--border);flex-shrink:0}
.rtab{flex:1;padding:10px;font-family:'Space Mono',monospace;font-size:10px;letter-spacing:1px;text-align:center;cursor:pointer;color:var(--muted);border-bottom:2px solid transparent;transition:all .2s;background:none;border-top:none;border-left:none;border-right:none}
.rtab.active{color:var(--accent);border-bottom-color:var(--accent)}
.vid-grid{display:grid;gap:6px;padding:12px 16px;flex-shrink:0}
.vid-tile{position:relative;border-radius:10px;overflow:hidden;aspect-ratio:4/3;background:#050810;border:2px solid var(--border);transition:border-color .3s,box-shadow .3s;display:flex;flex-direction:column;align-items:center;justify-content:center}
.vid-tile.speaking{border-color:var(--accent);box-shadow:0 0 14px ${t.accent}44}
.vid-tile.mine{border-color:var(--accent2)}
.vid-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.vid-label{position:absolute;bottom:0;left:0;right:0;background:rgba(0,0,0,.55);padding:4px 8px;font-family:'Space Mono',monospace;font-size:9px;color:var(--accent3);letter-spacing:.5px}
.vid-label.you{color:var(--accent2)}
.ctrl-row{display:flex;justify-content:center;gap:14px;padding:10px 16px;flex-shrink:0;border-top:1px solid var(--border)}
.ctrl-col{display:flex;flex-direction:column;align-items:center;gap:4px}
.ctrl-btn{width:48px;height:48px;border-radius:50%;border:1px solid var(--border);background:var(--surface2);display:flex;align-items:center;justify-content:center;font-size:18px;cursor:pointer;transition:all .15s}
.ctrl-btn:hover{border-color:var(--accent);transform:scale(1.05)}
.ctrl-btn.on{background:${t.accent}18;border-color:var(--accent)}
.ctrl-lbl{font-size:8px;font-family:'Space Mono',monospace;color:var(--muted);letter-spacing:.5px}
.chat-body{flex:1;overflow-y:auto;padding:12px 16px;display:flex;flex-direction:column;gap:10px}
.chat-msg{display:flex;gap:8px;animation:fadeUp .2s ease}
.chat-msg.mine{flex-direction:row-reverse}
@keyframes fadeUp{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
.msg-ava{width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:14px;flex-shrink:0;border:1px solid var(--border);align-self:flex-end}
.msg-col{display:flex;flex-direction:column;max-width:74%}
.chat-msg.mine .msg-col{align-items:flex-end}
.msg-name{font-size:9px;font-family:'Space Mono',monospace;color:var(--text2);margin-bottom:3px}
.bubble{background:var(--surface2);border:1px solid var(--border);border-radius:12px 12px 12px 2px;padding:9px 12px;font-size:13px;line-height:1.5;color:var(--text)}
.chat-msg.mine .bubble{background:${t.accent}18;border-color:${t.accent}33;border-radius:12px 12px 2px 12px}
.bimg{border-radius:10px;overflow:hidden;border:1px solid var(--border);margin-top:4px}
.tcard{background:var(--surface);border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:8px;padding:9px 11px;margin-top:4px;cursor:pointer}
.tcard:hover{border-color:var(--accent)}
.reactions{display:flex;gap:4px;margin-top:5px;flex-wrap:wrap}
.rxn{background:var(--surface2);border:1px solid var(--border);border-radius:10px;padding:2px 7px;font-size:11px;cursor:pointer;transition:all .15s;display:flex;align-items:center;gap:3px}
.rxn:hover{border-color:var(--accent)}
.rxn.mine{border-color:${t.accent}66;background:${t.accent}14}
.rxn-n{font-size:9px;font-family:'Space Mono',monospace;color:var(--text2)}
.msg-time{font-size:9px;color:var(--muted);margin-top:3px;font-family:'Space Mono',monospace}
.chat-footer{padding:10px 16px 14px;border-top:1px solid var(--border);flex-shrink:0}
.ctools{display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap}
.ctool{background:none;border:1px solid var(--border);border-radius:6px;padding:4px 9px;font-size:10px;color:var(--text2);cursor:pointer;font-family:'Space Mono',monospace;letter-spacing:.5px;transition:all .15s}
.ctool:hover,.ctool.on{border-color:var(--accent);color:var(--accent);background:${t.accent}0f}
.chat-row{display:flex;gap:8px;align-items:flex-end}
.chat-inp{flex:1;background:var(--surface2);border:1px solid var(--border);border-radius:20px;padding:9px 14px;font-family:'DM Sans',sans-serif;font-size:13px;color:var(--text);outline:none;resize:none;max-height:80px;line-height:1.4}
.chat-inp::placeholder{color:var(--muted)}
.send-btn{width:36px;height:36px;border-radius:50%;background:var(--accent);border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:15px;flex-shrink:0;color:#fff;transition:all .15s}
.send-btn:hover{opacity:.85;transform:scale(1.05)}
.task-card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:8px;display:flex;align-items:flex-start;gap:10px;cursor:pointer;transition:all .2s}
.task-card:hover{border-color:var(--muted)}
.task-card.done{opacity:.5}
.t-check{width:18px;height:18px;border-radius:4px;border:1.5px solid var(--muted);flex-shrink:0;margin-top:2px;display:flex;align-items:center;justify-content:center;font-size:11px;transition:all .15s}
.t-check.on{background:var(--accent);border-color:var(--accent);color:#fff}
.pdot{width:6px;height:6px;border-radius:50%;flex-shrink:0;margin-top:5px}
.p-hi{background:var(--danger)}.p-md{background:var(--accent3)}.p-lo{background:var(--muted)}
.add-dashed{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:10px;background:none;border:1px dashed var(--border);border-radius:10px;color:var(--muted);font-family:'Space Mono',monospace;font-size:11px;cursor:pointer;transition:all .15s}
.add-dashed:hover{border-color:var(--accent);color:var(--accent)}
.m-card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:8px;display:flex;align-items:center;gap:12px;transition:all .2s}
.m-card:hover{border-color:var(--muted);transform:translateX(2px)}
.on-dot{width:8px;height:8px;border-radius:50%;background:var(--green);flex-shrink:0}
.off-dot{width:8px;height:8px;border-radius:50%;background:var(--muted);flex-shrink:0}
.s-section{padding:16px 16px 0}
.s-label{font-family:'Space Mono',monospace;font-size:10px;letter-spacing:2px;color:var(--muted);text-transform:uppercase;margin-bottom:12px;display:flex;align-items:center;gap:8px}
.s-label::after{content:'';flex:1;height:1px;background:var(--border)}
.pfp-big{width:80px;height:80px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:38px;border:3px solid var(--accent);margin:0 auto 16px;background:linear-gradient(135deg,var(--surface2),var(--surface));cursor:pointer;transition:all .2s;box-shadow:0 0 20px ${t.accent}33;overflow:hidden;padding:0}
.pfp-big:hover{transform:scale(1.05)}
.ava-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:4px}
.ava-opt{aspect-ratio:1;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:24px;border:2px solid var(--border);cursor:pointer;transition:all .15s;background:var(--surface2)}
.ava-opt:hover{border-color:var(--accent);transform:scale(1.08)}
.ava-opt.sel{border-color:var(--accent);background:${t.accent}18}
.name-inp{width:100%;background:var(--surface2);border:1px solid var(--border);border-radius:10px;padding:11px 14px;font-family:'DM Sans',sans-serif;font-size:14px;color:var(--text);outline:none;transition:border-color .15s}
.name-inp:focus{border-color:var(--accent)}
.name-inp::placeholder{color:var(--muted)}
.theme-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.theme-opt{border:2px solid var(--border);border-radius:12px;padding:12px;cursor:pointer;transition:all .15s;display:flex;align-items:center;gap:10px}
.theme-opt:hover{border-color:var(--muted)}
.theme-opt.sel{border-color:var(--accent);background:${t.accent}0f}
.theme-swatch{width:32px;height:32px;border-radius:8px;flex-shrink:0;border:1px solid var(--border)}
.save-btn{display:block;margin:16px 16px 0;width:calc(100% - 32px);background:var(--accent);color:#fff;border:none;border-radius:10px;padding:13px;font-family:'Space Mono',monospace;font-size:12px;font-weight:700;letter-spacing:1px;cursor:pointer;transition:all .15s}
.save-btn:hover{opacity:.88}
::-webkit-scrollbar{width:3px}
::-webkit-scrollbar-track{background:var(--bg)}
::-webkit-scrollbar-thumb{background:var(--border);border-radius:2px}
`;
}

// ── DATA ─────────────────────────────────────────────────────
// Members array - will be populated from connected users
const MEMBERS = [];

// Tasks array - will be populated from database
const TASKS_DATA = [];

// Chat messages - will be populated in real-time
const INIT_CHAT = [];

// ── CANVAS ────────────────────────────────────────────────────
function drawTerminal(c) {
  const x = c.getContext("2d");
  x.fillStyle="#050810"; x.fillRect(0,0,c.width,c.height);
  ["#ff5f57","#febc2e","#28c840"].forEach((col,i)=>{ x.fillStyle=col; x.beginPath(); x.arc(12+i*14,12,5,0,Math.PI*2); x.fill(); });
  x.font="11px 'Space Mono',monospace";
  [["#3a5a7a","$ forge deploy --network base",20,34],["#5ab4ff","✓ GuildRanks deployed",20,52],["#5ab4ff","✓ BuildToken verified",20,66],["#3ae0ff","→ 0x4f2a...8b3c",20,80],["#3a5a7a","$ forge test",20,98],["#3aff8a","All 14 tests passed (2.1s)",20,112]].forEach(([col,txt,px,py])=>{ x.fillStyle=col; x.fillText(txt,px,py); });
}

function drawPixels(c) {
  const x=c.getContext("2d");
  x.fillStyle="#050810"; x.fillRect(0,0,c.width,c.height);
  const pal=["#3ae0ff","#5ab4ff","#0a2a3a","#0a1a3a","#a0d8ff","#050810","#102a4a","#3aff8a"];
  const sz=Math.floor(c.width/20);
  for(let y=0;y<c.height;y+=sz) for(let px=0;px<c.width;px+=sz){ x.fillStyle=pal[Math.floor(Math.random()*pal.length)]; x.fillRect(px,y,sz-1,sz-1); }
}

function animateVid(canvas, member, frameRef) {
  if(!canvas) return;
  const x=canvas.getContext("2d"); let f=0;
  const bg=["#051020","#071828","#081a28"]; const fg=["#1a4060","#0e2a40","#152a3a"];
  const tick=()=>{
    f++;
    const g=x.createLinearGradient(0,0,canvas.width,canvas.height);
    g.addColorStop(0,bg[f%bg.length]); g.addColorStop(1,fg[f%fg.length]);
    x.fillStyle=g; x.fillRect(0,0,canvas.width,canvas.height);
    x.fillStyle=`rgba(90,180,255,${0.03+0.01*Math.sin(f*.15)})`;
    for(let y=0;y<canvas.height;y+=4) x.fillRect(0,y,canvas.width,1);
    x.font=`${Math.floor(canvas.width*.32)}px serif`; x.textAlign="center"; x.textBaseline="middle";
    x.fillText(member.emoji,canvas.width/2,canvas.height/2+Math.sin(f*.07)*3);
    if(member.speaking){ const p=.5+.5*Math.sin(f*.18); x.strokeStyle=`rgba(90,180,255,${.3+.4*p})`; x.lineWidth=2+p*2; x.beginPath(); x.arc(canvas.width/2,canvas.height/2,canvas.width*.42,0,Math.PI*2); x.stroke(); }
    frameRef.current=requestAnimationFrame(tick);
  };
  frameRef.current=requestAnimationFrame(tick);
}

// ── SMALL COMPONENTS ──────────────────────────────────────────
function CanvasImg({ draw, w=340, h=130 }) {
  const r=useRef();
  useEffect(()=>{ if(r.current) draw(r.current); },[]);
  return <canvas ref={r} width={w} height={h} style={{width:"100%",height:"auto",display:"block"}} />;
}

function BlueToad({ size=24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style={{display:"block"}}>
      <ellipse cx="16" cy="19" rx="12" ry="9" fill="#3ab4ff"/>
      <ellipse cx="16" cy="13" rx="9" ry="7" fill="#3ab4ff"/>
      <ellipse cx="10" cy="9" rx="4" ry="4" fill="#5acfff"/>
      <ellipse cx="22" cy="9" rx="4" ry="4" fill="#5acfff"/>
      <circle cx="10" cy="9" r="2" fill="#0a1e38"/>
      <circle cx="22" cy="9" r="2" fill="#0a1e38"/>
      <circle cx="11" cy="8" r=".7" fill="white"/>
      <circle cx="23" cy="8" r=".7" fill="white"/>
      <path d="M12 22 Q16 25 20 22" stroke="#1a6eaa" strokeWidth="1.2" strokeLinecap="round" fill="none"/>
      <ellipse cx="16" cy="21" rx="6" ry="4" fill="#7ad8ff" opacity="0.5"/>
    </svg>
  );
}

function ProfileTile({ member, isMine=false }) {
  return (
    <div className={`vid-tile${member.speaking?" speaking":""}${isMine?" mine":""}`} style={{background:isMine?"#050f1a":member.bg||"#050810"}}>
      <div style={{width:56,height:56,borderRadius:"50%",background:isMine?"linear-gradient(135deg,var(--accent),#006a9a)":`linear-gradient(135deg,${member.bg||"#0a1a2a"},#050810)`,border:isMine?"2px solid var(--accent2)":"2px solid var(--border)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:28}}>
        {member.emoji}
      </div>
      <div style={{fontFamily:"Space Mono,monospace",fontSize:9,color:isMine?"var(--accent2)":"var(--text2)",letterSpacing:.5,marginTop:6}}>{isMine?"YOU":member.name}</div>
      <div style={{position:"absolute",top:6,right:6,background:"rgba(0,0,0,.6)",borderRadius:4,padding:"2px 5px",fontSize:10,opacity:.7}}>📷</div>
      {member.muted&&<div style={{position:"absolute",top:6,left:6,background:"rgba(0,0,0,.6)",borderRadius:4,padding:"2px 5px",fontSize:10}}>🔇</div>}
    </div>
  );
}

function VideoTile({ member, isMine=false }) {
  const r=useRef(); const fr=useRef();
  useEffect(()=>{ animateVid(r.current,member,fr); return()=>{ if(fr.current) cancelAnimationFrame(fr.current); }; },[member]);
  return (
    <div className={`vid-tile${member.speaking?" speaking":""}${isMine?" mine":""}`}>
      <canvas ref={r} width={200} height={150} className="vid-canvas"/>
      {member.muted&&<div style={{position:"absolute",top:6,right:6,background:"rgba(0,0,0,.6)",borderRadius:4,padding:"2px 5px",fontSize:10}}>🔇</div>}
      <div className={`vid-label${isMine?" you":""}`}>{isMine?"YOU (LIVE)":member.name}</div>
    </div>
  );
}

// Real local camera tile — uses the device camera via getUserMedia
function SelfVideoTile({ stream, muted, name }) {
  const videoRef = useRef(null);
  useEffect(() => {
    const v = videoRef.current;
    if (v && stream) {
      v.srcObject = stream;
      v.play().catch(() => {});
    }
  }, [stream]);
  return (
    <div className="vid-tile mine">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="vid-canvas"
        style={{ objectFit: "cover", transform: "scaleX(-1)" }}
      />
      {muted && <div style={{position:"absolute",top:6,right:6,background:"rgba(0,0,0,.6)",borderRadius:4,padding:"2px 5px",fontSize:10}}>🔇</div>}
      <div className="vid-label you">YOU (LIVE)</div>
    </div>
  );
}

function ChatMsg({ msg, onReact, onThread }) {
  const [picker,setPicker]=useState(false);
  return (
    <div className={`chat-msg${msg.mine?" mine":""}`}>
      {!msg.mine&&<div className="msg-ava" style={{background:msg.from.bg||"#0a1a2a"}}>{msg.from.emoji}</div>}
      <div className="msg-col">
        {!msg.mine&&<div className="msg-name">{msg.from.name} · <span className={`rank-chip ${msg.from.rc}`}>{msg.from.rank}</span></div>}
        {msg.text&&<div className="bubble">{msg.text}</div>}
        {msg.imageType&&<div className="bimg"><CanvasImg draw={msg.imageType==="terminal"?drawTerminal:drawPixels} w={260} h={110}/></div>}
        {msg.thread&&(
          <div className="tcard" onClick={()=>onThread(msg.thread)}>
            <div style={{fontFamily:"Space Mono,monospace",fontSize:9,color:"var(--accent)",letterSpacing:1,marginBottom:4}}>📌 THREAD</div>
            <div style={{fontSize:12,fontWeight:600,marginBottom:3,color:"var(--text)"}}>{msg.thread.title}</div>
            <div style={{fontSize:11,color:"var(--text2)",lineHeight:1.4}}>{msg.thread.preview}</div>
            <div style={{fontSize:10,fontFamily:"Space Mono,monospace",color:"var(--muted)",marginTop:5}}>↩ {msg.thread.replies} replies · tap to open</div>
          </div>
        )}
        <div className="reactions">
          {(msg.reactions||[]).map((r,i)=>(
            <div key={i} className={`rxn${r.mine?" mine":""}`} onClick={()=>onReact(msg.id,r.e)}>{r.e}<span className="rxn-n">{r.n}</span></div>
          ))}
          <div className="rxn" onClick={()=>setPicker(v=>!v)}>＋</div>
        </div>
        {picker&&(
          <div style={{display:"flex",gap:4,flexWrap:"wrap",marginTop:4,background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:8,padding:6}}>
            {EMOJI_REACTIONS.map(e=><span key={e} style={{cursor:"pointer",fontSize:16}} onClick={()=>{onReact(msg.id,e);setPicker(false);}}>{e}</span>)}
          </div>
        )}
        <div className="msg-time">{msg.time}</div>
      </div>
      {msg.mine&&<div className="msg-ava" style={{background:"#0a2a3a"}}>🐸</div>}
    </div>
  );
}

// ── SETTINGS ─────────────────────────────────────────────────
function Settings({ profile, theme, env, baseMode, baseActive, onBaseMode, onSave, onClose }) {
  const [name,  setName]  = useState(profile.name);
  const [emoji, setEmoji] = useState(profile.emoji);
  const [rank,  setRank]  = useState(profile.rank);
  const [photo, setPhoto] = useState(profile.photo||null);
  const [thm,   setThm]   = useState(theme);
  const [tab,   setTab]   = useState(profile.photo?"photo":"emoji");
  const [saved, setSaved] = useState(false);
  const fileRef = useRef(null);

  const handlePhoto = e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => { setPhoto(ev.target.result); setTab("photo"); };
    reader.readAsDataURL(file);
  };

  const save = () => {
    onSave({ name, emoji, rank, photo: tab==="photo"?photo:null, theme:thm });
    setSaved(true);
    setTimeout(()=>{ setSaved(false); onClose(); },700);
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="smodal" onClick={e=>e.stopPropagation()}>
        <div className="m-handle"/>
        <div style={{padding:"0 16px 14px",borderBottom:"1px solid var(--border)"}}>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:22,letterSpacing:2,color:"var(--accent)"}}>SETTINGS</div>
          <div style={{fontSize:12,color:"var(--text2)"}}>Profile & appearance</div>
        </div>

        <div className="s-section">
          <div className="s-label">PROFILE PICTURE</div>
          <label style={{display:"block",textAlign:"center",marginBottom:12,cursor:"pointer"}}>
            <div className="pfp-big" style={{margin:"0 auto 8px"}}>
              {tab==="photo"&&photo
                ? <img src={photo} alt="pfp" style={{width:"100%",height:"100%",objectFit:"cover",borderRadius:"50%"}}/>
                : <span style={{fontSize:38}}>{emoji}</span>}
            </div>
            <div style={{fontSize:11,color:"var(--text2)",fontFamily:"Space Mono,monospace"}}>tap circle to upload photo</div>
            <input type="file" accept="image/*" style={{display:"none"}} onChange={handlePhoto}/>
          </label>
          <input ref={fileRef} type="file" accept="image/*" style={{display:"none"}} onChange={handlePhoto}/>

          {/* Visible label wrapping a real file input — works on all mobile browsers */}
          <label style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,width:"100%",padding:"10px",marginBottom:12,borderRadius:6,border:"1px dashed var(--border)",color:"var(--text2)",fontFamily:"DM Sans,sans-serif",fontSize:12,cursor:"pointer",transition:"all .15s"}}
            onMouseOver={e=>e.currentTarget.style.borderColor="var(--accent)"}
            onMouseOut={e=>e.currentTarget.style.borderColor="var(--border)"}>
            📷 UPLOAD PHOTO
            <input type="file" accept="image/*" capture="user" style={{display:"none"}} onChange={handlePhoto}/>
          </label>
          <div style={{display:"flex",gap:6,marginBottom:12}}>
            <button className={`ftab${tab==="photo"?" active":""}`} style={{flex:1}} onClick={()=>setTab("photo")} disabled={!photo}>{photo?"✓ USE PHOTO":"NO PHOTO YET"}</button>
            <button className={`ftab${tab==="emoji"?" active":""}`} style={{flex:1}} onClick={()=>setTab("emoji")}>USE EMOJI</button>
          </div>
          {tab==="emoji"&&(
            <div className="ava-grid">
              {AVATARS.map(a=><div key={a} className={`ava-opt${emoji===a?" sel":""}`} onClick={()=>setEmoji(a)}>{a}</div>)}
            </div>
          )}
          {tab==="photo"&&photo&&(
            <div style={{display:"flex",alignItems:"center",gap:10,background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:10,padding:"10px 12px",marginBottom:12}}>
              <img src={photo} alt="pfp" style={{width:40,height:40,borderRadius:"50%",objectFit:"cover",border:"2px solid var(--accent)"}}/>
              <div style={{flex:1}}><div style={{fontSize:12,fontWeight:600,color:"var(--text)"}}>Photo uploaded</div><div style={{fontSize:10,color:"var(--text2)"}}>Tap upload to change</div></div>
              <button className="btn-g" style={{fontSize:11,color:"var(--danger)",borderColor:"var(--danger)"}} onClick={()=>{ setPhoto(null); setTab("emoji"); }}>✕</button>
            </div>
          )}
        </div>

        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">DISPLAY NAME</div>
          <input className="name-inp" value={name} onChange={e=>setName(e.target.value)} placeholder="Your handle..." maxLength={20}/>
        </div>

        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">RANK</div>
          <div style={{display:"flex",gap:8}}>
            {RANKS.map(r=><button key={r} className={`ftab${rank===r?" active":""}`} style={{flex:1}} onClick={()=>setRank(r)}>{r}</button>)}
          </div>
        </div>

        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">THEME</div>
          <div className="theme-grid">
            {Object.entries(THEMES).map(([key,th])=>(
              <div key={key} className={`theme-opt${thm===key?" sel":""}`} onClick={()=>setThm(key)}>
                <div className="theme-swatch" style={{background:`linear-gradient(135deg,${th.bg} 50%,${th.accent} 50%)`,borderColor:th.border}}/>
                <div>
                  <div style={{fontSize:13,fontWeight:600,color:"var(--text)"}}>{th.icon} {th.label}</div>
                  <div style={{fontSize:10,fontFamily:"Space Mono,monospace",color:"var(--text2)",marginTop:2}}>{key==="dark"?"Default dark":key==="light"?"Clean & bright":key==="pink"?"Soft blossom":"Cool frost"}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">BASE MODE</div>
          <div className="bm-seg">
            {[["auto","AUTO"],["on","ON"],["off","OFF"]].map(([v,l])=>(
              <button key={v} className={`bm-opt${baseMode===v?" sel":""}`} onClick={()=>onBaseMode(v)}>{l}</button>
            ))}
          </div>
          <div style={{fontSize:11,color:"var(--text2)",lineHeight:1.5,marginTop:8,fontFamily:"Space Mono,monospace"}}>
            Host: {ENV_LABEL[env]||"WEB"} · Base features {baseActive?"ON":"OFF"}
            <br/>
            {baseMode==="auto"?"Auto-follows the app you open in (Base, Farcaster, or web).":baseMode==="on"?"Forcing Base behaviors on.":"Base behaviors off — plain web mode."}
          </div>
        </div>

        <button className="save-btn" onClick={save}>{saved?"✓ SAVED!":"SAVE CHANGES"}</button>
      </div>
    </div>
  );
}

// ── CREATE ROOM MODAL ──────────────────────────��──────────────
function CreateRoomModal({ onClose, onCreate }) {
  const [name,  setName]  = useState("");
  const [type,  setType]  = useState("voice");
  const [topic, setTopic] = useState("");

  const create = () => {
    if(!name.trim()) return;
    onCreate({ name:name.trim(), type, topic:topic.trim() });
    onClose();
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="smodal" onClick={e=>e.stopPropagation()}>
        <div className="m-handle"/>
        <div style={{padding:"0 16px 14px",borderBottom:"1px solid var(--border)"}}>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:22,letterSpacing:2,color:"var(--accent)"}}>CREATE ROOM</div>
          <div style={{fontSize:12,color:"var(--text2)"}}>Start a new session</div>
        </div>
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">ROOM NAME</div>
          <input className="name-inp" value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Design Review, Bug Bash..." maxLength={40} autoFocus/>
        </div>
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">TYPE</div>
          <div style={{display:"flex",gap:8}}>
            {[["voice","🎙️ VOICE"],["video","📹 VIDEO"]].map(([v,l])=>(
              <button key={v} className={`ftab${type===v?" active":""}`} style={{flex:1}} onClick={()=>setType(v)}>{l}</button>
            ))}
          </div>
        </div>
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">TOPIC <span style={{color:"var(--muted)",fontFamily:"DM Sans,sans-serif",fontSize:10,letterSpacing:0,textTransform:"none"}}>(optional)</span></div>
          <input className="name-inp" value={topic} onChange={e=>setTopic(e.target.value)} placeholder="What are you working on?" maxLength={80}/>
        </div>
        <div style={{padding:"20px 16px 0",display:"flex",gap:8}}>
          <button className="btn-g" style={{flex:1,padding:12}} onClick={onClose}>CANCEL</button>
          <button className="btn-p" style={{flex:2,opacity:name.trim()?"1":"0.4",cursor:name.trim()?"pointer":"default"}} onClick={create}>🚀 START ROOM</button>
        </div>
        <div style={{height:16}}/>
      </div>
    </div>
  );
}

// ── ADD TASK MODAL ────────────────────────────────────────────
function AddTaskModal({ projects, onClose, onCreate }) {
  const [title,    setTitle]    = useState("");
  const [app,      setApp]      = useState(projects[0]?.id||"GUILD APP");
  const [assignee, setAssignee] = useState("Me");
  const [priority, setPriority] = useState("med");

  const create = () => {
    if(!title.trim()) return;
    onCreate({ id:Date.now(), title:title.trim(), app, assignee, priority, done:false });
    onClose();
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="smodal" onClick={e=>e.stopPropagation()}>
        <div className="m-handle"/>
        <div style={{padding:"0 16px 14px",borderBottom:"1px solid var(--border)"}}>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:22,letterSpacing:2,color:"var(--accent)"}}>ADD TASK</div>
          <div style={{fontSize:12,color:"var(--text2)"}}>Add a new task to the board</div>
        </div>
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">TASK TITLE</div>
          <input className="name-inp" value={title} onChange={e=>setTitle(e.target.value)} placeholder="What needs to be done?" maxLength={80} autoFocus/>
        </div>
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">PROJECT</div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
            {projects.map(p=>(
              <button key={p.id} className={`ftab${app===p.id?" active":""}`} onClick={()=>setApp(p.id)}>{p.icon} {p.name}</button>
            ))}
          </div>
        </div>
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">ASSIGNEE</div>
          <input className="name-inp" value={assignee} onChange={e=>setAssignee(e.target.value)} placeholder="Who is responsible?" maxLength={40}/>
        </div>
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">PRIORITY</div>
          <div style={{display:"flex",gap:8}}>
            {[["high","🔴 HIGH"],["med","🟡 MED"],["low","⚪ LOW"]].map(([v,l])=>(
              <button key={v} className={`ftab${priority===v?" active":""}`} style={{flex:1}} onClick={()=>setPriority(v)}>{l}</button>
            ))}
          </div>
        </div>
        <div style={{padding:"20px 16px 0",display:"flex",gap:8}}>
          <button className="btn-g" style={{flex:1,padding:12}} onClick={onClose}>CANCEL</button>
          <button className="btn-p" style={{flex:2,opacity:title.trim()?"1":"0.4",cursor:title.trim()?"pointer":"default"}} onClick={create}>✅ ADD TASK</button>
        </div>
        <div style={{height:16}}/>
      </div>
    </div>
  );
}

// ── VOICE ROOM ────────────────────────────────────────────────
function VoiceRoom({ onClose, profile, room }) {
  const [rtab,     setRtab]     = useState("video");
  const [mic,      setMic]      = useState(false);
  const [cam,      setCam]      = useState(false);
  const [camPeers, setCamPeers] = useState([]);
  const [audioPeers, setAudioPeers] = useState([]);
  const [msgs,  setMsgs]  = useState([]);
  const [input, setInput] = useState("");
  const [mode,  setMode]  = useState("text");
  const [thread,setThread]= useState(null);
  const [stream, setStream] = useState(null);
  const [mediaError, setMediaError] = useState("");
  const [needsNewTab, setNeedsNewTab] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [appUrl, setAppUrl] = useState("");
  const endRef = useRef();
  const streamRef = useRef(null);

  // Are we embedded in an iframe (v0 preview, Farcaster/Base Mini App host)?
  const inIframe = typeof window !== "undefined" && (() => { try { return window.self !== window.top; } catch { return true; } })();

  // Capture the app URL on mount (window is not available during SSR)
  useEffect(() => {
    try { setAppUrl(window.location.href); } catch {}
  }, []);

  // Try the Base/Farcaster SDK first; returns true if it handled the open
  const openViaSdk = async () => {
    try {
      if (sdk?.actions?.openUrl) { await sdk.actions.openUrl(appUrl || window.location.href); return true; }
    } catch {}
    return false;
  };

  // Anchor click handler: let the SDK open it inside Base/Warpcast,
  // otherwise allow the native anchor navigation (new tab) to proceed.
  const handleOpenClick = async (e) => {
    const handled = await openViaSdk();
    if (handled && e?.preventDefault) e.preventDefault();
  };

  useEffect(()=>{ endRef.current?.scrollIntoView({behavior:"smooth"}); },[msgs]);

  // Stop all tracks and release the camera/mic when leaving the room
  useEffect(()=>{
    return ()=>{
      if(streamRef.current){
        streamRef.current.getTracks().forEach(tr=>tr.stop());
        streamRef.current=null;
      }
    };
  },[]);

  // Acquire a media stream with the requested audio/video constraints
  const acquireStream = async (wantVideo, wantAudio) => {
    if(!wantVideo && !wantAudio){
      // Nothing requested — tear down any existing stream
      if(streamRef.current){
        streamRef.current.getTracks().forEach(tr=>tr.stop());
        streamRef.current=null;
        setStream(null);
      }
      return;
    }
    if(!navigator.mediaDevices?.getUserMedia){
      setMediaError("Camera/mic not supported on this device or browser.");
      return;
    }
    setRequesting(true);
    setMediaError("");
    setNeedsNewTab(false);
    try{
      // Release the old stream before requesting a new one
      if(streamRef.current){
        streamRef.current.getTracks().forEach(tr=>tr.stop());
        streamRef.current=null;
      }
      const media = await navigator.mediaDevices.getUserMedia({
        video: wantVideo ? { facingMode:"user", width:{ideal:640}, height:{ideal:480} } : false,
        audio: wantAudio,
      });
      streamRef.current = media;
      setStream(media);
      // Sync audio track enabled state with mic toggle
      media.getAudioTracks().forEach(tr=>{ tr.enabled = wantAudio; });
    }catch(err){
      console.log("[v0] getUserMedia error:", err?.name, err?.message);
      if(err?.name==="NotAllowedError" || err?.name==="SecurityError"){
        if(inIframe){
          // The embedding app/preview didn't delegate camera permission to the iframe
          setMediaError("This view is embedded, so the camera is blocked here even if your browser allows it. Open the app in your browser to go live.");
          setNeedsNewTab(true);
        }else{
          setMediaError("Camera/mic permission was denied. Allow access when prompted, then try again.");
        }
      }
      else if(err?.name==="NotFoundError" || err?.name==="OverconstrainedError") setMediaError("No camera or microphone found on this device.");
      else if(err?.name==="NotReadableError") setMediaError("Your camera is in use by another app. Close it and try again.");
      else setMediaError("Could not access camera/mic. Please try again.");
      setCam(false);
    }finally{
      setRequesting(false);
    }
  };

  const toggleCam = async () => {
    const next = !cam;
    setCam(next);
    await acquireStream(next, mic);
  };

  const toggleMic = async () => {
    const next = !mic;
    setMic(next);
    if(streamRef.current && streamRef.current.getAudioTracks().length>0){
      // Already have an audio track — just enable/disable it
      streamRef.current.getAudioTracks().forEach(tr=>{ tr.enabled = next; });
    }else{
      await acquireStream(cam, next);
    }
  };

  const me={id:"me",name:profile.name,emoji:profile.emoji,rank:profile.rank||"SPAWN",rc:"r-spawn",bg:"#051828",speaking:false,muted:!mic};
  const hasVideo = cam && stream && stream.getVideoTracks().length>0;
  const totalCam=camPeers.length+(hasVideo?1:0);
  const cols=totalCam<=1?"1fr":"1fr 1fr";

  const send=()=>{
    const txt=input.trim(); if(!txt&&mode==="text") return;
    const base={id:Date.now(),from:{...me,rc:"r-arch"},mine:true,time:"now",reactions:[]};
    if(mode==="text")   setMsgs(m=>[...m,{...base,text:txt}]);
    if(mode==="image")  setMsgs(m=>[...m,{...base,text:txt||undefined,imageType:"terminal"}]);
    if(mode==="thread") setMsgs(m=>[...m,{...base,text:txt||undefined,thread:{title:`Thread: ${txt||"New topic"}`,preview:"Started by you just now.",replies:0}}]);
    setInput("");
  };

  const react=(id,e)=>setMsgs(m=>m.map(msg=>{
    if(msg.id!==id) return msg;
    const rxns=msg.reactions||[]; const ex=rxns.find(r=>r.e===e);
    if(ex) return{...msg,reactions:rxns.map(r=>r.e===e?{...r,n:r.n+(r.mine?-1:1),mine:!r.mine}:r).filter(r=>r.n>0)};
    return{...msg,reactions:[...rxns,{e,n:1,mine:true}]};
  }));

  const onKey=e=>{ if(e.key==="Enter"&&!e.shiftKey){ e.preventDefault(); send(); } };

  if(thread) return(
    <div className="overlay" onClick={()=>setThread(null)}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="m-handle"/>
        <div style={{padding:"0 16px 12px",borderBottom:"1px solid var(--border)",flexShrink:0}}>
          <button className="btn-g" style={{marginBottom:8,fontSize:11}} onClick={()=>setThread(null)}>← Back</button>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:18,letterSpacing:2,color:"var(--accent)"}}>{thread.title}</div>
          <div style={{fontSize:12,color:"var(--text2)"}}>{thread.replies} replies</div>
        </div>
        <div className="chat-body">
          <div style={{background:"var(--surface2)",border:"1px solid var(--border)",borderLeft:"3px solid var(--accent)",borderRadius:8,padding:"10px 12px"}}>
            <div style={{fontSize:11,color:"var(--text2)",lineHeight:1.5}}>{thread.preview}</div>
          </div>
          <div style={{textAlign:"center",color:"var(--muted)",fontFamily:"Space Mono,monospace",fontSize:10,padding:"24px 0"}}>Connect signaling server to see live replies</div>
        </div>
        <div className="chat-footer">
          <div className="chat-row">
            <textarea className="chat-inp" rows={1} placeholder="Reply to thread..." value={input} onChange={e=>setInput(e.target.value)} onKeyDown={onKey}/>
            <button className="send-btn" onClick={send}>↑</button>
          </div>
        </div>
      </div>
    </div>
  );

  return(
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="m-handle"/>
        <div style={{padding:"0 16px 10px",flexShrink:0}}>
          <div className="live-dot">LIVE</div>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:20,letterSpacing:2,color:"var(--accent)"}}>{room?.name || "TOAD BUILD GUILD"}</div>
          <div style={{fontSize:12,color:"var(--text2)"}}>{room?.topic || (room?.type==="voice" ? "Voice room" : "Video room")}</div>
        </div>
        <div className="rtabs">
          {[["video","📹 VIDEO"],["chat","💬 CHAT"]].map(([v,l])=>(
            <button key={v} className={`rtab${rtab===v?" active":""}`} onClick={()=>setRtab(v)}>{l}</button>
          ))}
        </div>

        {rtab==="video"&&(
          <>
            <div className="vid-grid" style={{gridTemplateColumns:cols}}>
              {camPeers.map(m=><VideoTile key={m.id} member={m}/>)}
              {hasVideo
                ? <SelfVideoTile stream={stream} muted={!mic} name={me.name}/>
                : <ProfileTile member={me} isMine/>}
              {audioPeers.map(m=><ProfileTile key={m.id} member={m}/>)}
            </div>
            {requesting&&(
              <div style={{textAlign:"center",fontSize:11,color:"var(--accent)",fontFamily:"Space Mono,monospace",padding:"0 16px 8px"}}>Requesting camera/mic access…</div>
            )}
            {mediaError&&(
              <div style={{margin:"0 16px 10px",background:"rgba(255,74,58,0.12)",border:"1px solid var(--danger)",borderRadius:8,padding:"10px 12px",fontSize:11,color:"var(--danger)",lineHeight:1.4}}>
                {mediaError}
                {needsNewTab&&(
                  <a href={appUrl||"#"} target="_blank" rel="noopener noreferrer" onClick={handleOpenClick} style={{display:"block",textAlign:"center",textDecoration:"none",marginTop:8,width:"100%",background:"var(--accent)",color:"#fff",border:"none",borderRadius:6,padding:"8px 12px",fontSize:11,fontWeight:700,letterSpacing:0.5,cursor:"pointer",boxSizing:"border-box"}}>OPEN IN BROWSER ↗</a>
                )}
              </div>
            )}
            <div className="ctrl-row">
              {[
                {icon:mic?"🎙️":"🔇",label:mic?"MIC ON":"MUTED",on:mic,fn:toggleMic},
                {icon:cam?"📹":"📷",label:cam?"CAM ON":"CAM OFF",on:cam,fn:toggleCam},
                {icon:"🖥️",label:"SCREEN",on:false,fn:()=>{}},
                {icon:"💬",label:"CHAT",on:false,fn:()=>setRtab("chat")},
              ].map((c,i)=>(
                <div key={i} className="ctrl-col">
                  <button className={`ctrl-btn${c.on?" on":""}`} onClick={c.fn} disabled={requesting&&(i===0||i===1)}>{c.icon}</button>
                  <span className="ctrl-lbl">{c.label}</span>
                </div>
              ))}
            </div>
            <button className="btn-d" style={{margin:"0 16px 20px"}} onClick={onClose}>🐸 LEAVE ROOM</button>
          </>
        )}

        {rtab==="chat"&&(
          <>
            <div className="chat-body">
              {msgs.map(m=><ChatMsg key={m.id} msg={m} onReact={react} onThread={setThread}/>)}
              <div ref={endRef}/>
            </div>
            <div className="chat-footer">
              <div className="ctools">
                {[["text","✏️ TEXT"],["image","🖼️ IMAGE"],["thread","📌 THREAD"]].map(([v,l])=>(
                  <button key={v} className={`ctool${mode===v?" on":""}`} onClick={()=>setMode(v)}>{l}</button>
                ))}
                <button className="ctool">📎 FILE</button>
              </div>
              {mode==="image"&&<div style={{background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:8,padding:"6px 10px",marginBottom:8,fontSize:11,color:"var(--text2)"}}>🖼️ Add a caption — real upload drops in on deploy.</div>}
              {mode==="thread"&&<div style={{background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:8,padding:"6px 10px",marginBottom:8,fontSize:11,color:"var(--text2)"}}>📌 Your message becomes a threaded topic.</div>}
              <div className="chat-row">
                <textarea className="chat-inp" rows={1} placeholder={mode==="image"?"Add a caption...":mode==="thread"?"Thread title...":"Say something, frog..."} value={input} onChange={e=>setInput(e.target.value)} onKeyDown={onKey}/>
                <button className="send-btn" onClick={send}>↑</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── COMMENTS MODAL ────────────────────────────────────────────
function CommentsModal({ post, profile, me, onClose, onCommentAdded, getRelativeTime, apiBase = "/api/posts" }) {
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmComment, setConfirmComment] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const endRef = useRef(null);

  // Delete a comment (author or Architect). Optimistically remove, but RESTORE
  // if the server rejects it so the UI only reflects what actually persisted.
  const handleDeleteComment = async (commentId) => {
    setDeleteBusy(true);
    const snapshot = comments;
    setComments(c => c.filter(x => x.id !== commentId));
    try {
      const res = await fetch(`${apiBase}/${post.id}/comments?commentId=${commentId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actorFid: me?.fid || profile.fid || 0 }),
      });
      if (!res.ok) {
        console.log("[v0] Comment delete rejected:", res.status);
        setComments(snapshot); // restore — it did not persist
      }
    } catch (e) {
      console.log("[v0] Error deleting comment:", e);
      setComments(snapshot);
    } finally {
      setDeleteBusy(false);
      setConfirmComment(null);
    }
  };

  // Fetch comments for this post
  useEffect(() => {
    const fetchComments = async () => {
      try {
        const res = await fetch(`${apiBase}/${post.id}/comments`);
        if (res.ok) {
          const data = await res.json();
          setComments(data);
        }
      } catch (e) {
        console.log("[v0] Error fetching comments:", e);
      } finally {
        setLoading(false);
      }
    };
    fetchComments();
  }, [post.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [comments]);

  const handleSend = async () => {
    if (!input.trim() || sending) return;
    setSending(true);
    try {
      const res = await fetch(`${apiBase}/${post.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fid: profile.fid || 0,
          username: profile.username || profile.name,
          display_name: profile.name,
          pfp_url: profile.photo,
          rank: profile.rank || "SPAWN",
          body: input.trim(),
        }),
      });
      if (res.ok) {
        const newComment = await res.json();
        setComments(c => [...c, newComment]);
        setInput("");
        onCommentAdded();
      }
    } catch (e) {
      console.log("[v0] Error posting comment:", e);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="smodal" style={{ maxHeight: "80dvh", display: "flex", flexDirection: "column" }} onClick={e => e.stopPropagation()}>
        <div className="m-handle" />
        <div style={{ padding: "0 16px 14px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ fontFamily: "Bebas Neue,sans-serif", fontSize: 22, letterSpacing: 2, color: "var(--accent)" }}>COMMENTS</div>
          <div style={{ fontSize: 12, color: "var(--text2)" }}>on {post.display_name || post.username}&apos;s post</div>
        </div>

        {/* Original post preview */}
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", background: "var(--surface)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <div style={{ width: 28, height: 28, borderRadius: "50%", background: "#0a1a2a", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, overflow: "hidden", border: "2px solid var(--border)" }}>
              {post.pfp_url ? <img src={post.pfp_url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : "🐸"}
            </div>
            <span style={{ fontSize: 12, fontWeight: 600 }}>{post.display_name || post.username}</span>
            <span className={`rank-chip r-${(post.rank || "spawn").toLowerCase()}`} style={{ fontSize: 9 }}>{post.rank || "SPAWN"}</span>
          </div>
          <div style={{ fontSize: 13, color: "var(--text2)", lineHeight: 1.4 }}><Linkify text={post.body.length > 100 ? post.body.slice(0, 100) + "..." : post.body}/></div>
          {firstUrl(post.body) && <LinkEmbed url={firstUrl(post.body)}/>}
        </div>

        {/* Comments list */}
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 16px", minHeight: 150 }}>
          {loading ? (
            <div style={{ textAlign: "center", padding: "20px", color: "var(--text2)", fontSize: 13 }}>Loading comments...</div>
          ) : comments.length === 0 ? (
            <div style={{ textAlign: "center", padding: "30px 20px" }}>
              <div style={{ fontSize: 28, marginBottom: 8 }}>💬</div>
              <div style={{ fontSize: 13, color: "var(--text2)" }}>No comments yet. Be the first!</div>
            </div>
          ) : (
            comments.map(c => (
              <div key={c.id} style={{ display: "flex", gap: 10, marginBottom: 14 }}>
                <div style={{ width: 32, height: 32, borderRadius: "50%", background: "#0a1a2a", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0, overflow: "hidden", border: "2px solid var(--border)" }}>
                  {c.pfp_url ? <img src={c.pfp_url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : "🐸"}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{c.display_name || c.username}</span>
                    <span className={`rank-chip r-${(c.rank || "spawn").toLowerCase()}`} style={{ fontSize: 9 }}>{c.rank || "SPAWN"}</span>
                    <span style={{ fontSize: 10, color: "var(--muted)", fontFamily: "Space Mono,monospace" }}>{getRelativeTime(c.created_at)}</span>
                    {(Number(c.fid) === Number(me?.fid) || isArchitect(me?.role)) && (
                      <button title="Delete" onClick={() => setConfirmComment(c)} style={{ marginLeft: "auto", background: "none", border: "none", color: "var(--text2)", fontSize: 12, cursor: "pointer", padding: 0 }}>🗑</button>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: "var(--text)", lineHeight: 1.4 }}><Linkify text={c.body}/></div>
                </div>
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>

        {/* Comment input */}
        <div style={{ padding: "12px 16px", borderTop: "1px solid var(--border)", display: "flex", gap: 10, alignItems: "center" }}>
          <div style={{ width: 32, height: 32, borderRadius: "50%", background: "linear-gradient(135deg,var(--accent),var(--accent2))", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0, overflow: "hidden" }}>
            {profile.photo ? <img src={profile.photo} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : profile.emoji}
          </div>
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === "Enter" && handleSend()}
            placeholder="Write a comment..."
            style={{ flex: 1, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "10px 12px", color: "var(--text)", fontSize: 13, outline: "none" }}
          />
          <button
            onClick={handleSend}
            disabled={sending || !input.trim()}
            style={{ background: "var(--accent)", color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontSize: 12, fontWeight: 600, cursor: sending || !input.trim() ? "default" : "pointer", opacity: sending || !input.trim() ? 0.5 : 1 }}
          >
            {sending ? "..." : "SEND"}
          </button>
        </div>
      </div>

      {confirmComment && (
        <ConfirmDialog
          title="DELETE COMMENT?"
          message="This comment will be permanently removed. This can't be undone."
          busy={deleteBusy}
          onConfirm={()=>handleDeleteComment(confirmComment.id)}
          onCancel={()=>setConfirmComment(null)}
        />
      )}
    </div>
  );
}

// ── FEED ─────────────────────────────────────────────────────
function Feed({ onRoom, profile, me, onCreateRoom, onGoCrew }) {
  const [posts, setPosts] = useState([]);
  const [filter,  setFilter]  = useState("all");
  const [compose, setCompose] = useState("");
  const [ptag,    setPtag]    = useState("build");
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState("");
   const [activeComments, setActiveComments] = useState(null); // post id for comments modal
  const [confirmPost, setConfirmPost] = useState(null); // post pending delete confirmation
 const [sharePost, setSharePost] = useState(null); // post being shared
  const [deleteBusy, setDeleteBusy] = useState(false);
  const trusted = isTrusted(me?.role);
  // A guest is trying to post a link if their compose text contains one.
  const composeHasLink = containsLink(compose);
  const filtered=filter==="all"?posts:posts.filter(p=>p.tag===filter);
  
  // Increment comment count locally when a comment is added
  const handleCommentAdded = (postId) => {
    setPosts(p => p.map(x => x.id === postId ? { ...x, comments: x.comments + 1 } : x));
  };

  // Fetch posts from database
  useEffect(() => {
    const fetchPosts = async () => {
      try {
        const res = await fetch("/api/posts");
        if (res.ok) {
          const data = await res.json();
          setPosts(data);
        }
      } catch (e) {
        console.log("[v0] Error fetching posts:", e);
      } finally {
        setLoading(false);
      }
    };
    fetchPosts();
  }, []);

  // Helper to get relative time
  const getRelativeTime = (dateStr) => {
    const now = new Date();
    const date = new Date(dateStr);
    const diffMs = now - date;
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHr = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHr / 24);
    
    if (diffSec < 60) return "now";
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;
    return `${diffDay}d ago`;
  };

  // Post to database
  const handleDeploy = async () => {
    if (!compose.trim() || posting) return;
    // Guard client-side: guests can't post links.
    if (composeHasLink && !trusted) {
      setPostError("Only trusted toads can post links. Get vetted on the Crew page.");
      return;
    }
    setPosting(true);
    setPostError("");
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fid: Number(profile.fid) || Number(me?.fid) || 0,
          username: profile.username || profile.name,
          display_name: profile.name,
          pfp_url: profile.photo,
          rank: profile.rank || "SPAWN",
          tag: ptag,
          body: compose.trim(),
        }),
      });
      if (res.ok) {
        const newPost = await res.json();
        setPosts(p => [newPost, ...p]);
        setCompose("");
      } else if (res.status === 403) {
        setPostError("Only trusted toads can post links. Get vetted on the Crew page.");
      } else {
        setPostError("Could not post. Please try again.");
      }
    } catch (e) {
      console.log("[v0] Error posting:", e);
      setPostError("Could not post. Please try again.");
    } finally {
      setPosting(false);
    }
  };

  // Delete a post (author or Architect). Optimistically remove, but RESTORE
  // if the server rejects it so the UI only reflects what actually persisted.
  const handleDeletePost = async (postId) => {
    setDeleteBusy(true);
    const snapshot = posts;
    setPosts(p => p.filter(x => x.id !== postId));
    try {
      const res = await fetch(`/api/posts/${postId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actorFid: me?.fid || profile.fid || 0 }),
      });
      if (!res.ok) {
        console.log("[v0] Post delete rejected:", res.status);
        setPosts(snapshot); // restore — it did not persist
      }
    } catch (e) {
      console.log("[v0] Error deleting post:", e);
      setPosts(snapshot);
    } finally {
      setDeleteBusy(false);
      setConfirmPost(null);
    }
  };

  // Handle like
  return (
    <>
      <div className="live-banner">
        <div style={{fontSize:11,color:"var(--muted)",fontFamily:"Space Mono,monospace",letterSpacing:1,marginBottom:8}}>NO ACTIVE SESSIONS</div>
        <div style={{fontSize:15,fontWeight:600,marginBottom:6}}>Start a room to collaborate</div>
        {trusted ? (
          <>
            <div style={{fontSize:12,color:"var(--text2)",marginBottom:12}}>Voice or video chat with your guild members</div>
            <button className="btn-p" onClick={onCreateRoom}>+ CREATE ROOM</button>
          </>
        ) : (
          <>
            <div style={{fontSize:12,color:"var(--text2)",marginBottom:12,lineHeight:1.5}}>🔒 Voice & video rooms are for trusted toads. Get vetted by the council to join.</div>
            <button className="btn-p" onClick={onGoCrew}>BECOME A MEMBER</button>
          </>
        )}
      </div>

      <div className="card" style={{display:"flex",flexDirection:"column",gap:10}}>
        <div style={{display:"flex",gap:10,alignItems:"flex-start"}}>
          <div style={{width:34,height:34,borderRadius:"50%",background:"linear-gradient(135deg,var(--accent),var(--accent2))",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,flexShrink:0,overflow:"hidden"}}>
            {profile.photo?<img src={profile.photo} alt="pfp" style={{width:"100%",height:"100%",objectFit:"cover"}}/>:profile.emoji}
          </div>
          <textarea style={{background:"none",border:"none",color:"var(--text)",fontFamily:"DM Sans,sans-serif",fontSize:14,resize:"none",width:"100%",outline:"none",minHeight:60}} placeholder="Ship something, share an idea, report a bug..." value={compose} onChange={e=>setCompose(e.target.value)}/>
        </div>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",borderTop:"1px solid var(--border)",paddingTop:10}}>
          <div style={{display:"flex",gap:6}}>
            {[["chat","CHAT"],["build","BUILD"],["idea","IDEA"],["game","GAME"],["bug","BUG"]].map(([t,l])=>(
              <button key={t} className="btn-g" style={ptag===t?{borderColor:"var(--accent)",color:"var(--accent)"}:{}} onClick={()=>setPtag(t)}>{l}</button>
            ))}
          </div>
          <button className="btn-p" style={{width:"auto",padding:"7px 16px",opacity:(posting||(composeHasLink&&!trusted))?0.5:1,cursor:(composeHasLink&&!trusted)?"default":"pointer"}} onClick={handleDeploy} disabled={posting}>{posting?"...":"DEPLOY"}</button>
        </div>
        {composeHasLink && !trusted && (
          <div style={{fontSize:11,color:"var(--text2)",lineHeight:1.5,background:"var(--surface2)",borderRadius:8,padding:"8px 10px",display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}>
            <span>🔒 Links are for trusted toads only.</span>
            <button className="btn-g" style={{fontSize:10,borderColor:"var(--accent)",color:"var(--accent)",whiteSpace:"nowrap"}} onClick={onGoCrew}>GET VETTED</button>
          </div>
        )}
        {postError && (
          <div style={{fontSize:11,color:"var(--danger)",lineHeight:1.4}}>{postError}</div>
        )}
      </div>

      <div className="ftabs">
        {[["all","ALL"],["chat","CHAT"],["build","BUILDS"],["idea","IDEAS"],["game","GAMES"],["bug","BUGS"]].map(([v,l])=>(
          <button key={v} className={`ftab${filter===v?" active":""}`} onClick={()=>setFilter(v)}>{l}</button>
        ))}
      </div>
      <div className="sec-hdr">RECENT DROPS</div>

      {loading ? (
        <div style={{textAlign:"center",padding:"40px 20px",background:"var(--surface)",border:"1px solid var(--border)",borderRadius:12}}>
          <div style={{fontSize:24,marginBottom:12,animation:"pulse 1.5s infinite"}}>🐸</div>
          <div style={{fontSize:13,color:"var(--text2)"}}>Loading posts...</div>
        </div>
      ) : filtered.length === 0 ? (
        <div style={{textAlign:"center",padding:"40px 20px",background:"var(--surface)",border:"1px solid var(--border)",borderRadius:12}}>
          <div style={{fontSize:40,marginBottom:12}}>📡</div>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:18,color:"var(--accent)",letterSpacing:1,marginBottom:8}}>NO POSTS YET</div>
          <div style={{fontSize:13,color:"var(--text2)",lineHeight:1.5}}>Be the first to share something with the guild</div>
        </div>
      ) : (
        filtered.map(post=>(
          <div key={post.id} className="card" style={Number(post.fid)===-1?{borderColor:"var(--accent)",background:"var(--surface)"}:undefined}>
            <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10}}>
              <div style={{width:36,height:36,borderRadius:"50%",background:Number(post.fid)===-1?"linear-gradient(135deg,var(--accent),var(--accent2))":"#0a1a2a",display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0,overflow:"hidden",border:"2px solid var(--border)"}}>
                {Number(post.fid)===-1 ? "🛡️" : post.pfp_url ? (
                  <img src={post.pfp_url} alt="" style={{width:"100%",height:"100%",objectFit:"cover"}}/>
                ) : "🐸"}
              </div>
              <div style={{flex:1}}>
                <div style={{fontSize:13,fontWeight:600,display:"flex",alignItems:"center",gap:6}}>{post.display_name || post.username || "Builder"}{Number(post.fid)===-1 ? <span className="role-badge role-arch">OVERSEER</span> : <span className={`rank-chip r-${(post.rank||"spawn").toLowerCase()}`}>{post.rank||"SPAWN"}</span>}</div>
                <div style={{display:"flex",alignItems:"center",gap:8}}>
                  <span style={{fontSize:11,color:"var(--text2)",fontFamily:"Space Mono,monospace"}}>{getRelativeTime(post.created_at)}</span>
                  <span className={`tag tag-${post.tag}`}>{post.tag.toUpperCase()}</span>
                </div>
              </div>
            </div>
            <div style={{fontSize:14,lineHeight:1.55,color:"var(--text)",marginBottom:12}}><Linkify text={post.body}/>
            {firstUrl(post.body) && <LinkEmbed url={firstUrl(post.body)}/>}</div>
            {post.has_image&&<div style={{borderRadius:8,border:"1px solid var(--border)",marginBottom:12,overflow:"hidden"}}><CanvasImg draw={post.image_type==="terminal"?drawTerminal:drawPixels}/></div>}
            <div style={{display:"flex",gap:4,alignItems:"center"}}>
              <ReactionBar id={post.id} apiBase="/api/posts" reactions={post.reactions} storageKey="toad_post_reactions"/>
              <button style={{display:"flex",alignItems:"center",gap:4,background:"none",border:"1px solid transparent",borderRadius:6,padding:"5px 9px",color:"var(--text2)",fontSize:12,cursor:"pointer"}} onClick={()=>setActiveComments(post)}>💬 {post.comments}</button>
              <button style={{display:"flex",alignItems:"center",gap:4,background:"none",border:"1px solid transparent",borderRadius:6,padding:"5px 9px",color:"var(--text2)",fontSize:12,cursor:"pointer"}} onClick={()=>setSharePost(post)}>↗ Share</button>
              {(Number(post.fid) === Number(me?.fid) || isArchitect(me?.role)) && (
                <button title="Delete" style={{display:"flex",alignItems:"center",gap:4,background:"none",border:"1px solid transparent",borderRadius:6,padding:"5px 9px",color:"var(--text2)",fontSize:12,cursor:"pointer",marginLeft:"auto"}} onClick={()=>setConfirmPost(post)}>🗑</button>
              )}
            </div>
          </div>
        ))
      )}
      
      {activeComments && (
        <CommentsModal 
          post={activeComments} 
          profile={profile} 
          me={me}
          onClose={() => setActiveComments(null)}
          onCommentAdded={() => handleCommentAdded(activeComments.id)}
          getRelativeTime={getRelativeTime}
        />
      )}

      {sharePost && (
        <ShareMenu
          text={`"${sharePost.body.length > 180 ? sharePost.body.slice(0, 180) + "..." : sharePost.body}" — ${sharePost.display_name || sharePost.username || "a builder"} on Toad Build Guild 🐸`}
          embedUrl={APP_EMBED}
          onClose={() => setSharePost(null)}
        />
      )}

      {confirmPost && (
        <ConfirmDialog
          title="DELETE POST?"
          message="This post will be permanently removed from the feed. This can't be undone."
          busy={deleteBusy}
          onConfirm={()=>handleDeletePost(confirmPost.id)}
          onCancel={()=>setConfirmPost(null)}
        />
      )}
    </>
  );
}

const DEFAULT_PROJECTS = [
  { id:"GUILD APP",   icon:"⚙️", name:"GUILD APP" },
  { id:"BOG RUNNER",  icon:"🎮", name:"BOG RUNNER" },
  { id:"TOAD FRAMES", icon:"🖼️", name:"TOAD FRAMES" },
  { id:"TOKEN",       icon:"🪙", name:"TOKEN" },
];

const PROJECT_ICONS = ["⚙️","🎮","🖼️","🪙","🚀","🛠️","🎨","🔮","🌿","⚡","💎","🐸"];

function ManageProjectsModal({ projects, onClose, onAdd, onRemove }) {
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("🚀");

  const add = () => {
    if (!name.trim()) return;
    onAdd({ id: name.trim().toUpperCase(), icon, name: name.trim().toUpperCase() });
    setName(""); setIcon("🚀");
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="smodal" onClick={e=>e.stopPropagation()}>
        <div className="m-handle"/>
        <div style={{padding:"0 16px 14px",borderBottom:"1px solid var(--border)"}}>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:22,letterSpacing:2,color:"var(--accent)"}}>MANAGE PROJECTS</div>
          <div style={{fontSize:12,color:"var(--text2)"}}>Add or remove projects from the board</div>
        </div>

        {/* existing projects */}
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">ACTIVE PROJECTS</div>
          {projects.map(p=>(
            <div key={p.id} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 0",borderBottom:"1px solid var(--border)"}}>
              <span style={{fontSize:20}}>{p.icon}</span>
              <span style={{flex:1,fontFamily:"Space Mono,monospace",fontSize:12,color:"var(--text)"}}>{p.name}</span>
              <button className="btn-g" style={{fontSize:11,color:"var(--danger)",borderColor:"var(--danger)"}} onClick={()=>onRemove(p.id)}>REMOVE</button>
            </div>
          ))}
        </div>

        {/* add new */}
        <div className="s-section" style={{marginTop:16}}>
          <div className="s-label">ADD NEW PROJECT</div>
          <input className="name-inp" value={name} onChange={e=>setName(e.target.value)} placeholder="Project name..." maxLength={30} style={{marginBottom:12}}/>
          <div className="s-label" style={{marginBottom:8}}>PICK AN ICON</div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(6,1fr)",gap:8,marginBottom:16}}>
            {PROJECT_ICONS.map(i=>(
              <div key={i} onClick={()=>setIcon(i)} style={{aspectRatio:"1",borderRadius:8,border:`2px solid ${icon===i?"var(--accent)":"var(--border)"}`,background:icon===i?"var(--accent)18":"var(--surface2)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,cursor:"pointer",transition:"all .15s"}}>{i}</div>
            ))}
          </div>
          <button className="btn-p" style={{opacity:name.trim()?"1":"0.4",cursor:name.trim()?"pointer":"default"}} onClick={add}>+ ADD PROJECT</button>
        </div>

        <div style={{padding:"16px 16px 0"}}>
          <button className="btn-g" style={{width:"100%",padding:12}} onClick={onClose}>DONE</button>
        </div>
        <div style={{height:16}}/>
      </div>
    </div>
  );
}

function Board({ me }) {
  const [missions, setMissions] = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [projects, setProjects] = useState(()=>{ try{ const s=localStorage.getItem("toad_projects"); return s?JSON.parse(s):DEFAULT_PROJECTS; }catch{ return DEFAULT_PROJECTS; } });
  const [filter,   setFilter]   = useState("all");
  const [showAdd,  setShowAdd]  = useState(false);
  const [showMgr,  setShowMgr]  = useState(false);
  const [confirmMission, setConfirmMission] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const saveProjects = p => { setProjects(p); try{ localStorage.setItem("toad_projects",JSON.stringify(p)); }catch{} };
  const myName = me?.display_name || me?.username || "A toad builder";

  // Load missions from the database.
  const load = async () => {
    try {
      const res = await fetch("/api/missions");
      if (res.ok) setMissions(await res.json());
    } catch (e) {
      console.log("[v0] Error loading missions:", e);
    } finally {
      setLoading(false);
    }
  };
  useEffect(()=>{ load(); }, []);

  // Create a mission tied to the current toad.
  const addTask = async (task) => {
    try {
      const res = await fetch("/api/missions", {
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body: JSON.stringify({
          title: task.title,
          project: task.app,
          assignee: task.assignee,
          priority: task.priority,
          creator_fid: me?.fid ?? null,
          creator_name: myName,
        }),
      });
      if (res.ok) { const m = await res.json(); setMissions(ms=>[m, ...ms]); }
    } catch (e) {
      console.log("[v0] Error adding mission:", e);
    }
  };

  // Whether the current toad may interact with a mission's checkbox.
  // Checking off = trusted toads; reopening = the creator (or Architect).
  const canCheck = (m) => !m.done
    ? isTrusted(me?.role)
    : (Number(m.creator_fid) === Number(me?.fid) || isArchitect(me?.role));

  // Toggle completion. Completing auto-announces to the feed via the Overseer.
  // Optimistic, but reverts if the server rejects (permissions enforced there too).
  const toggle = async (mission) => {
    if (!canCheck(mission)) return;
    const next = !mission.done;
    const snapshot = missions;
    setMissions(ms=>ms.map(x=>x.id===mission.id?{...x, done: next, completed_by_name: next?myName:null}:x));
    try {
      const res = await fetch(`/api/missions/${mission.id}`, {
        method:"PATCH",
        headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ actorFid: me?.fid ?? null, actorName: myName, done: next }),
      });
      if (res.ok) {
        const updated = await res.json();
        setMissions(ms=>ms.map(x=>x.id===mission.id?updated:x));
      } else {
        setMissions(snapshot); // rejected — restore truth
      }
    } catch (e) {
      console.log("[v0] Error toggling mission:", e);
      setMissions(snapshot);
    }
  };

  // Delete a mission (creator or Architect only — enforced server-side too).
  // Optimistically remove, but RESTORE if the server rejects it so the
  // delete only "sticks" in the UI when it actually persisted in the DB.
  const removeMission = async (mission) => {
    setConfirmBusy(true);
    const snapshot = missions;
    setMissions(ms=>ms.filter(x=>x.id!==mission.id));
    try {
      const res = await fetch(`/api/missions/${mission.id}`, {
        method:"DELETE",
        headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ actorFid: me?.fid ?? null }),
      });
      if (!res.ok) {
        console.log("[v0] Mission delete rejected:", res.status);
        setMissions(snapshot); // restore — it did not persist
      }
    } catch (e) {
      console.log("[v0] Error deleting mission:", e);
      setMissions(snapshot);
    } finally {
      setConfirmBusy(false);
      setConfirmMission(null);
    }
  };

  const addProject = p => { if(!projects.find(x=>x.id===p.id)) saveProjects([...projects,p]); };
  const removeProject = id => { saveProjects(projects.filter(p=>p.id!==id)); };

  const filtered = filter==="all"?missions:filter==="todo"?missions.filter(t=>!t.done):missions.filter(t=>t.done);
  const done = missions.filter(t=>t.done).length;

  // Whether the current toad may delete a given mission.
  const canDelete = (m) => Number(m.creator_fid) === Number(me?.fid) || isArchitect(me?.role);

  // Group filtered missions by their project, using local project meta for icon/name.
  const byProject = {};
  filtered.forEach(t=>{ const key=t.project||"GENERAL"; (byProject[key]=byProject[key]||[]).push(t); });
  const groups = Object.keys(byProject).map(key=>{
    const proj = projects.find(p=>p.id===key);
    return { id:key, name: proj?proj.name:key, icon: proj?proj.icon:"📦", items: byProject[key] };
  });

  return (
    <>
      <div className="sec-hdr">BULLETIN BOARD</div>
      <div className="ftabs">
        {[["all","ALL"],["todo","TODO"],["done","DONE"]].map(([v,l])=>(
          <button key={v} className={`ftab${filter===v?" active":""}`} onClick={()=>setFilter(v)}>{l}</button>
        ))}
      </div>

      <div className="card" style={{marginBottom:16}}>
        <div style={{display:"flex",justifyContent:"space-between",marginBottom:8}}>
          <span style={{fontFamily:"Space Mono,monospace",fontSize:11,color:"var(--text2)",letterSpacing:1}}>MODULAR MISSION PROGRESS</span>
          <span style={{fontFamily:"Space Mono,monospace",fontSize:12,color:"var(--accent)"}}>{done}/{missions.length}</span>
        </div>
        <div className="xp-bar" style={{height:6}}><div className="xp-fill" style={{width:missions.length?`${(done/missions.length)*100}%`:"0%"}}/></div>
      </div>

      {groups.map(group=>(
        <div key={group.id} style={{marginBottom:20}}>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:18,letterSpacing:1.5,marginBottom:10,display:"flex",alignItems:"center",gap:8}}>
            {group.icon} {group.name}
          </div>
          {group.items.map(t=>(
            <div key={t.id} className={`task-card${t.done?" done":""}`}>
              <div className={`pdot${t.priority==="high"?" p-hi":t.priority==="med"?" p-md":" p-lo"}`}/>
              <div
                className={`t-check${t.done?" on":""}`}
                onClick={()=>toggle(t)}
                title={canCheck(t) ? (t.done?"Reopen (creator only)":"Mark complete") : (t.done?"Only the builder who posted this can reopen it":"Only trusted toads can check off missions")}
                style={{cursor:canCheck(t)?"pointer":"not-allowed",opacity:canCheck(t)?1:0.45}}
              >{t.done?"✓":""}</div>
              <div style={{flex:1,cursor:canCheck(t)?"pointer":"default"}} onClick={()=>toggle(t)}>
                <div style={{fontSize:13,fontWeight:500,marginBottom:4,textDecoration:t.done?"line-through":"none",color:t.done?"var(--muted)":"var(--text)"}}>{t.title}</div>
                <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                  <span style={{fontSize:10,fontFamily:"Space Mono,monospace",color:"var(--accent2)"}}>{t.project}</span>
                  {t.assignee && <span style={{fontSize:10,color:"var(--text2)"}}>→ {t.assignee}</span>}
                  {t.done && t.completed_by_name && <span style={{fontSize:10,color:"var(--green)"}}>✓ {t.completed_by_name}</span>}
                </div>
              </div>
              {canDelete(t) && (
                <button title="Delete mission" onClick={(e)=>{ e.stopPropagation(); setConfirmMission(t); }} style={{background:"none",border:"none",color:"var(--text2)",fontSize:13,cursor:"pointer",padding:"4px 6px",flexShrink:0}}>🗑</button>
              )}
            </div>
          ))}
        </div>
      ))}

      {!loading && filtered.length===0 && (
        <div style={{textAlign:"center",padding:"36px 20px",background:"var(--surface)",border:"1px solid var(--border)",borderRadius:12,marginBottom:16}}>
          <div style={{fontSize:36,marginBottom:10}}>📋</div>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:18,color:"var(--accent)",letterSpacing:1,marginBottom:6}}>
            {filter==="done" ? "NO COMPLETED MISSIONS YET" : filter==="todo" ? "NO OPEN MISSIONS" : "NO MISSIONS ON THE BOARD"}
          </div>
          <div style={{fontSize:13,color:"var(--text2)",lineHeight:1.5}}>
            {filter==="all" ? "Add a task to a project to start tracking your build missions." : "Switch filters or add a new task to get going."}
          </div>
        </div>
      )}

      {loading && (
        <div style={{textAlign:"center",padding:"36px 20px",color:"var(--text2)",fontSize:13}}>
          <div style={{fontSize:24,marginBottom:10,animation:"pulse 1.5s infinite"}}>📋</div>
          Loading missions...
        </div>
      )}

      <div style={{display:"flex",gap:8,marginBottom:8}}>
        <button className="add-dashed" style={{flex:2}} onClick={()=>setShowAdd(true)}>+ ADD TASK</button>
        <button className="add-dashed" style={{flex:1}} onClick={()=>setShowMgr(true)}>⚙️ PROJECTS</button>
      </div>

      {showAdd&&<AddTaskModal projects={projects} onClose={()=>setShowAdd(false)} onCreate={addTask}/>}
      {showMgr&&<ManageProjectsModal projects={projects} onClose={()=>setShowMgr(false)} onAdd={addProject} onRemove={removeProject}/>}
      {confirmMission && (
        <ConfirmDialog
          title="DELETE MISSION?"
          message={`"${confirmMission.title}" will be permanently removed from the board. This can't be undone.`}
          busy={confirmBusy}
          onConfirm={()=>removeMission(confirmMission)}
          onCancel={()=>setConfirmMission(null)}
        />
      )}
    </>
  );
}

// ── CONFIRM DIALOG ────────────────────────────────────────────
// Reusable confirmation sheet. Used before any destructive delete.
// (Native confirm() is unreliable inside Mini App hosts, so we render
// our own.) `busy` disables the buttons while the delete is in flight.
function ConfirmDialog({ title = "Delete this?", message, confirmLabel = "DELETE", busy = false, onConfirm, onCancel }) {
  return (
    <div className="overlay" onClick={busy ? undefined : onCancel}>
      <div className="smodal" onClick={e=>e.stopPropagation()}>
        <div className="m-handle"/>
        <div style={{padding:"4px 18px 18px"}}>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:22,letterSpacing:1.5,color:"var(--danger)",marginBottom:8}}>{title}</div>
          {message && <div style={{fontSize:13,color:"var(--text2)",lineHeight:1.5,marginBottom:18}}>{message}</div>}
          <div style={{display:"flex",gap:10}}>
            <button className="btn-g" style={{flex:1}} disabled={busy} onClick={onCancel}>CANCEL</button>
            <button className="btn-d" style={{flex:1,opacity:busy?0.6:1}} disabled={busy} onClick={onConfirm}>{busy?"DELETING…":confirmLabel}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── BUILDER SHOWCASE ──────────────────────────────────────────
// Trusted builders show off their apps/games. Each build is a URL whose
// OG embed renders as a card, grouped under the builder's banner.
// Everyone can react and comment on a specific build.
function Showcase({ profile, me, onGoCrew }) {
  const getRelativeTime = (dateStr) => {
    const now = new Date();
    const date = new Date(dateStr);
    const diffSec = Math.floor((now - date) / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHr = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHr / 24);
    if (diffSec < 60) return "now";
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;
    return `${diffDay}d ago`;
  };
  const [builds, setBuilds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [desc, setDesc] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [activeComments, setActiveComments] = useState(null);
  const [confirmBuild, setConfirmBuild] = useState(null);
  const [shareBuild, setShareBuild] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const trusted = isTrusted(me?.role);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/api/showcase");
        if (res.ok) setBuilds(await res.json());
      } catch (e) {
        console.log("[v0] Error loading showcase:", e);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const submit = async () => {
    if (!title.trim() || !url.trim() || submitting) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch("/api/showcase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fid: me?.fid || profile.fid || 0,
          username: profile.username || profile.name,
          display_name: profile.name,
          pfp_url: profile.photo,
          rank: profile.rank || me?.rank || "SPAWN",
          title: title.trim(),
          url: url.trim(),
          description: desc.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setBuilds((b) => [data, ...b]);
        setTitle(""); setUrl(""); setDesc("");
      } else {
        setSubmitError(data.error || "Couldn't submit. Try again.");
      }
    } catch {
      setSubmitError("Couldn't submit. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const remove = async (buildId) => {
    setDeleteBusy(true);
    const snapshot = builds;
    setBuilds((bs) => bs.filter((x) => x.id !== buildId));
    try {
      const res = await fetch(`/api/showcase/${buildId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actorFid: me?.fid || profile.fid || 0 }),
      });
      if (!res.ok) setBuilds(snapshot);
    } catch {
      setBuilds(snapshot);
    } finally {
      setDeleteBusy(false);
      setConfirmBuild(null);
    }
  };

  // Group builds under each builder's banner, newest builder activity first.
  const groups = [];
  const byFid = new Map();
  for (const b of builds) {
    if (!byFid.has(b.fid)) {
      const g = { fid: b.fid, name: b.display_name || b.username || "Builder", pfp: b.pfp_url, rank: b.rank || "SPAWN", items: [] };
      byFid.set(b.fid, g);
      groups.push(g);
    }
    byFid.get(b.fid).items.push(b);
  }

  return (
    <>
      <div className="sec-hdr">BUILDER SHOWCASE</div>

      {trusted ? (
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Show off your build</div>
          <input className="name-inp" placeholder="App or game name" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80}/>
          <input className="name-inp" placeholder="https://your-app.xyz" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url"/>
          <textarea className="name-inp" style={{ resize: "none", minHeight: 48, fontFamily: "DM Sans,sans-serif" }} placeholder="One-liner about it (optional)" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={200}/>
          {submitError && <div style={{ fontSize: 11, color: "var(--danger)" }}>{submitError}</div>}
          <button className="btn-p" style={{ opacity: (!title.trim() || !url.trim() || submitting) ? 0.5 : 1 }} onClick={submit} disabled={submitting}>
            {submitting ? "..." : "+ SHOWCASE IT"}
          </button>
        </div>
      ) : (
        <div className="card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ fontSize: 12, color: "var(--text2)", lineHeight: 1.5 }}>🔒 Showcasing builds is for trusted toads. Everyone can react & comment.</div>
          <button className="btn-g" style={{ fontSize: 10, borderColor: "var(--accent)", color: "var(--accent)", whiteSpace: "nowrap" }} onClick={onGoCrew}>GET VETTED</button>
        </div>
      )}

      {loading ? (
        <div style={{ textAlign: "center", padding: "40px 20px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12 }}>
          <div style={{ fontSize: 24, marginBottom: 12, animation: "pulse 1.5s infinite" }}>🐸</div>
          <div style={{ fontSize: 13, color: "var(--text2)" }}>Loading builds...</div>
        </div>
      ) : groups.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px 20px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12 }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>🕹️</div>
          <div style={{ fontFamily: "Bebas Neue,sans-serif", fontSize: 18, color: "var(--accent)", letterSpacing: 1, marginBottom: 8 }}>NO BUILDS YET</div>
          <div style={{ fontSize: 13, color: "var(--text2)", lineHeight: 1.5 }}>Trusted builders: be the first to show off your app or game</div>
        </div>
      ) : (
        groups.map((g) => (
          <div key={g.fid} style={{ marginBottom: 16 }}>
            {/* Builder banner */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", background: "linear-gradient(135deg, var(--surface), var(--surface2))", border: "1px solid var(--border)", borderRadius: "12px 12px 0 0", borderBottom: "none" }}>
              <div style={{ width: 34, height: 34, borderRadius: "50%", background: "#0a1a2a", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, overflow: "hidden", border: "2px solid var(--accent)", flexShrink: 0 }}>
                {g.pfp ? <img src={g.pfp} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }}/> : "🐸"}
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                  {g.name}
                  <span className={`rank-chip r-${g.rank.toLowerCase()}`} style={{ fontSize: 9 }}>{g.rank}</span>
                </div>
                <div style={{ fontSize: 10, color: "var(--text2)", fontFamily: "Space Mono,monospace", letterSpacing: 1 }}>
                  {g.items.length} BUILD{g.items.length === 1 ? "" : "S"}
                </div>
              </div>
            </div>
            {/* Builds under the banner — compact 2-column grid */}
            <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderTop: "none", borderRadius: "0 0 12px 12px", padding: 10, display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 10 }}>
              {g.items.map((b) => (
                <div key={b.id} style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
                  <LinkEmbed url={b.url} variant="thumb"/>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 6 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{b.title}</div>
                    {(Number(b.fid) === Number(me?.fid) || isArchitect(me?.role)) && (
                      <button title="Remove" style={{ background: "none", border: "none", color: "var(--text2)", fontSize: 12, cursor: "pointer", flexShrink: 0, padding: 0 }} onClick={() => setConfirmBuild(b)}>🗑</button>
                    )}
                  </div>
                  {b.description && <div style={{ fontSize: 11.5, color: "var(--text2)", lineHeight: 1.4, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{b.description}</div>}
                  <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: "auto", flexWrap: "wrap" }}>
                    <ReactionBar id={b.id} apiBase="/api/showcase" reactions={b.reactions} storageKey="toad_showcase_reactions"/>
                    <button style={{ display: "flex", alignItems: "center", gap: 3, background: "none", border: "1px solid transparent", borderRadius: 6, padding: "4px 6px", color: "var(--text2)", fontSize: 12, cursor: "pointer" }} onClick={() => setActiveComments(b)}>💬 {b.comments || 0}</button>
                    <button title="Share" style={{ display: "flex", alignItems: "center", background: "none", border: "1px solid transparent", borderRadius: 6, padding: "4px 6px", color: "var(--text2)", fontSize: 12, cursor: "pointer" }} onClick={() => setShareBuild(b)}>↗</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      {activeComments && (
        <CommentsModal
          post={{ ...activeComments, body: activeComments.title + (activeComments.description ? ` — ${activeComments.description}` : "") }}
          profile={profile}
          me={me}
          apiBase="/api/showcase"
          onClose={() => setActiveComments(null)}
          onCommentAdded={() => setBuilds((bs) => bs.map((x) => x.id === activeComments.id ? { ...x, comments: (x.comments || 0) + 1 } : x))}
          getRelativeTime={getRelativeTime}
        />
      )}

      {shareBuild && (
        <ShareMenu
          text={`${shareBuild.title} — built by ${shareBuild.display_name || shareBuild.username || "a builder"} from Toad Build Guild 🐸`}
          embedUrl={shareBuild.url}
          onClose={() => setShareBuild(null)}
        />
      )}

      {confirmBuild && (
        <ConfirmDialog
          title="REMOVE BUILD?"
          message="This build will be removed from the showcase along with its comments. This can't be undone."
          busy={deleteBusy}
          onConfirm={() => remove(confirmBuild.id)}
          onCancel={() => setConfirmBuild(null)}
        />
      )}
    </>
  );
}

// ── INVITE A TOAD ─────────────────────────────────────────────
// Trusted members can send an invite directly to a chosen handle.
// We smart-route per platform: Farcaster casts an @mention, X opens a
// tweet intent that @mentions them, and ENS/Base names get a copyable
// invite (you can't DM an arbitrary onchain name).
// Universal mini app link: opens the guild INSIDE Base app / Farcaster on
// mobile (raw domain links just open a plain browser tab). The domain URL
// is kept for the cast embed, which renders the launchable miniapp card.
const APP_LINK = "https://farcaster.xyz/miniapps/_IThOuKR0CzL/toad-build-guild";
const APP_EMBED = "https://toad-build-guild.xyz";

// Detect the platform from the handle the user typed.
function detectPlatform(raw) {
  const h = raw.trim().toLowerCase();
  if (!h) return "farcaster";
  if (h.endsWith(".eth") || h.endsWith(".base.eth") || h.includes(".base.")) return "base";
  if (h.includes("x.com/") || h.includes("twitter.com/")) return "x";
  if (h.includes("warpcast.com/") || h.includes("farcaster")) return "farcaster";
  return "farcaster";
}

// Normalize "@name", "x.com/name", "https://..." → bare handle.
function cleanHandle(raw) {
  let h = raw.trim();
  h = h.replace(/^https?:\/\//i, "").replace(/^(www\.)?(x|twitter)\.com\//i, "").replace(/^(www\.)?warpcast\.com\//i, "");
  h = h.split(/[/?#]/)[0];
  return h.replace(/^@/, "");
}

function InviteModal({ me, onClose }) {
  const [handle, setHandle] = useState("");
  const [platform, setPlatform] = useState("farcaster"); // farcaster | x | base
  const [touchedPlatform, setTouchedPlatform] = useState(false);
  const [copied, setCopied] = useState(false);

  const inviter = me?.username ? `@${me.username}` : (me?.display_name || "a toad");
  const clean = cleanHandle(handle);

  // Auto-detect the platform from the handle until the user picks manually.
  const onHandleChange = (v) => {
    setHandle(v);
    if (!touchedPlatform) setPlatform(detectPlatform(v));
  };

  const messageFor = (mention) =>
    `${mention ? mention + " " : ""}You're invited to the Toad Build Guild by ${inviter} — a guild for onchain builders. Ship together, get vetted, climb the ranks. ${APP_LINK}`;

  const send = async () => {
    if (!clean) return;
    if (platform === "farcaster") {
      const text = messageFor(`@${clean}`);
      try {
        if (sdk?.actions?.composeCast) { await sdk.actions.composeCast({ text, embeds: [APP_EMBED] }); onClose(); return; }
      } catch (e) { console.log("[v0] composeCast failed:", e); }
      // Fallback: open Warpcast compose intent in a browser/host.
      const url = `https://warpcast.com/~/compose?text=${encodeURIComponent(text)}&embeds[]=${encodeURIComponent(APP_EMBED)}`;
      try { if (sdk?.actions?.openUrl) { await sdk.actions.openUrl(url); onClose(); return; } } catch {}
      window.open(url, "_blank");
      onClose();
    } else if (platform === "x") {
      const text = messageFor(`@${clean}`);
      const url = `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`;
      try { if (sdk?.actions?.openUrl) { await sdk.actions.openUrl(url); onClose(); return; } } catch {}
      window.open(url, "_blank");
      onClose();
    } else {
      // Base / ENS name: copy a ready-to-send invite to the clipboard.
      const text = messageFor(clean ? `Hey ${clean},` : "");
      try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(()=>setCopied(false), 2000); }
      catch { console.log("[v0] clipboard write failed"); }
    }
  };

  const PLATFORMS = [["farcaster","Farcaster"],["x","X"],["base","Base / ENS"]];
  const cta = platform === "base" ? (copied ? "✓ COPIED INVITE" : "COPY INVITE") : platform === "x" ? "OPEN TWEET" : "OPEN CAST";

  return (
    <div className="overlay" onClick={onClose}>
      <div className="smodal" onClick={e=>e.stopPropagation()}>
        <div className="m-handle"/>
        <div style={{padding:"0 16px 14px",borderBottom:"1px solid var(--border)"}}>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:22,letterSpacing:2,color:"var(--accent)"}}>INVITE A TOAD</div>
          <div style={{fontSize:12,color:"var(--text2)"}}>Send an invite to any handle</div>
        </div>
        <div style={{padding:16}}>
          <div style={{fontFamily:"Space Mono,monospace",fontSize:10,color:"var(--muted)",letterSpacing:1,marginBottom:6}}>PLATFORM</div>
          <div style={{display:"flex",gap:6,marginBottom:14}}>
            {PLATFORMS.map(([v,l])=>(
              <button key={v} onClick={()=>{ setPlatform(v); setTouchedPlatform(true); }}
                style={{flex:1,padding:"9px 4px",borderRadius:8,border:`1px solid ${platform===v?"var(--accent)":"var(--border)"}`,background:platform===v?"color-mix(in srgb, var(--accent) 12%, transparent)":"var(--surface2)",color:platform===v?"var(--accent)":"var(--text2)",fontFamily:"Space Mono,monospace",fontSize:11,letterSpacing:.5,cursor:"pointer"}}>
                {l}
              </button>
            ))}
          </div>

          <div style={{fontFamily:"Space Mono,monospace",fontSize:10,color:"var(--muted)",letterSpacing:1,marginBottom:6}}>HANDLE</div>
          <input
            value={handle}
            onChange={e=>onHandleChange(e.target.value)}
            placeholder={platform==="base"?"builder.base.eth":platform==="x"?"@handle on X":"@handle on Farcaster"}
            autoFocus
            style={{width:"100%",background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:8,padding:"11px 12px",color:"var(--text)",fontSize:14,fontFamily:"DM Sans,sans-serif",outline:"none"}}
          />

          {clean && (
            <div style={{fontSize:11,color:"var(--text2)",lineHeight:1.5,marginTop:10,background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:8,padding:"10px 12px"}}>
              {platform==="base"
                ? `Copies an invite for "${clean}" — paste it anywhere you can reach them.`
                : `Opens a prefilled ${platform==="x"?"tweet":"cast"} that @mentions ${clean} with your guild link.`}
            </div>
          )}

          <button className="btn-p" style={{marginTop:14,opacity:clean?1:0.5}} disabled={!clean} onClick={send}>{cta}</button>
        </div>
        <div style={{height:16}}/>
      </div>
    </div>
  );
}

// ─��� CREW ─────────────────────────────────────────────────────
// One member row, with optional Architect admin controls.
function MemberRow({ m, me, onAction, getRelativeTime }) {
  const initials = (m.display_name || m.username || "T").slice(0, 1).toUpperCase();
  const lastActive = m.last_active ? getRelativeTime(m.last_active) : "";
  const amArchitect = isArchitect(me.role);
  const isSelf = Number(m.fid) === Number(me.fid);
  return (
    <div className="m-card">
      <div style={{width:44,height:44,borderRadius:"50%",background:"#0a1a2a",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,flexShrink:0,border:"2px solid var(--border)",overflow:"hidden"}}>
        {m.pfp_url ? <img src={m.pfp_url} alt="" style={{width:"100%",height:"100%",objectFit:"cover"}}/> : initials}
      </div>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:14,fontWeight:600,marginBottom:3,display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}>
          <span style={{whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{m.display_name || m.username || "Toad"}</span>
          <span className={`role-badge ${ROLE_CLASS[m.role]||"role-guest"}`}>{ROLE_LABEL[m.role]||"GUEST"}</span>
          <span className={`rank-chip r-${(m.rank||"spawn").toLowerCase()}`}>{m.rank||"SPAWN"}</span>
        </div>
        <div style={{fontSize:11,color:"var(--text2)",fontFamily:"Space Mono,monospace"}}>
          {m.username ? `@${m.username}` : `fid ${m.fid}`} · {m.points||0} pts{lastActive?` · active ${lastActive}`:""}
        </div>
        {amArchitect && !isSelf && m.role !== "architect" && (
          <div style={{display:"flex",gap:6,marginTop:8,flexWrap:"wrap"}}>
            {m.role === "council" ? (
              <button className="btn-g" style={{fontSize:10}} onClick={()=>onAction(m.fid,"set-role","member")}>DEMOTE</button>
            ) : (
              <button className="btn-g" style={{fontSize:10,borderColor:"var(--purple)",color:"var(--purple)"}} onClick={()=>onAction(m.fid,"set-role","council")}>→ COUNCIL</button>
            )}
            {!isTrusted(m.role) ? (
              <button className="btn-g" style={{fontSize:10,borderColor:"var(--green)",color:"var(--green)"}} onClick={()=>onAction(m.fid,"set-role","member")}>MAKE MEMBER</button>
            ) : (
              <button className="btn-g" style={{fontSize:10,borderColor:"var(--danger)",color:"var(--danger)"}} onClick={()=>onAction(m.fid,"set-role","guest")}>REVOKE</button>
            )}
            <button className="btn-g" style={{fontSize:10,borderColor:"var(--danger)",color:"var(--danger)"}} onClick={()=>onAction(m.fid,"remove")}>REMOVE</button>
          </div>
        )}
      </div>
    </div>
  );
}

// A pending application card with approve/reject controls.
function ApplicationCard({ app, me, onApprove, onReject, getRelativeTime }) {
  const myFid = Number(me.fid);
  const alreadyVoted = (app.approver_fids || []).includes(myFid);
  const count = app.approval_count || 0;
  const canAct = canVet(me.role);
  return (
    <div className="card" style={{marginBottom:10}}>
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
        <div style={{width:38,height:38,borderRadius:"50%",background:"#0a1a2a",display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0,overflow:"hidden",border:"2px solid var(--border)"}}>
          {app.pfp_url ? <img src={app.pfp_url} alt="" style={{width:"100%",height:"100%",objectFit:"cover"}}/> : "🐸"}
        </div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:13,fontWeight:600}}>{app.display_name || app.username || "Toad"}</div>
          <div style={{fontSize:11,color:"var(--text2)",fontFamily:"Space Mono,monospace"}}>{app.username?`@${app.username}`:`fid ${app.fid}`} · {getRelativeTime(app.created_at)}</div>
        </div>
        <div style={{fontFamily:"Space Mono,monospace",fontSize:11,color:isArchitect(me.role)?"var(--gold)":"var(--accent)",fontWeight:700}}>{count}/3</div>
      </div>
      {app.pitch && <div style={{fontSize:13,color:"var(--text)",lineHeight:1.5,marginBottom:10,background:"var(--surface2)",borderRadius:8,padding:"8px 10px"}}>{app.pitch}</div>}
      {canAct ? (
        <div style={{display:"flex",gap:8}}>
          <button className="btn-p" style={{flex:1,opacity:alreadyVoted?0.5:1,cursor:alreadyVoted?"default":"pointer"}} disabled={alreadyVoted} onClick={()=>onApprove(app.id)}>
            {isArchitect(me.role) ? "APPROVE NOW" : alreadyVoted ? "VOTED ✓" : `APPROVE (${count}/3)`}
          </button>
          <button className="btn-g" style={{borderColor:"var(--danger)",color:"var(--danger)"}} onClick={()=>onReject(app.id)}>REJECT</button>
        </div>
      ) : (
        <div style={{fontSize:11,color:"var(--muted)",fontFamily:"Space Mono,monospace",textAlign:"center"}}>Awaiting council review</div>
      )}
    </div>
  );
}

function Crew({ me, profile, onMeChanged }) {
  const [members, setMembers] = useState([]);
  const [apps, setApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showApply, setShowApply] = useState(false);
  const [pitch, setPitch] = useState("");
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showInvite, setShowInvite] = useState(false);

  const getRelativeTime = (dateStr) => {
    if (!dateStr) return "";
    const diffMs = Date.now() - new Date(dateStr).getTime();
    const m = Math.floor(diffMs/60000), h = Math.floor(m/60), d = Math.floor(h/24);
    if (m < 1) return "now";
    if (m < 60) return `${m}m ago`;
    if (h < 24) return `${h}h ago`;
    return `${d}d ago`;
  };

  const load = async () => {
    try {
      const [mRes, aRes] = await Promise.all([
        fetch("/api/members"),
        fetch("/api/applications"),
      ]);
      if (mRes.ok) {
        const data = await mRes.json();
        setMembers(Array.isArray(data) ? data : (data.members || []));
      }
      if (aRes.ok) {
        const data = await aRes.json();
        setApps(Array.isArray(data) ? data : (data.applications || []));
      }
    } catch (e) {
      console.log("[v0] Error loading crew:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const myApp = apps.find(a => Number(a.fid) === Number(me.fid));
  const council = members.filter(m => m.role === "architect" || m.role === "council");
  const trusted = members.filter(m => m.role === "member");
  const guests = members.filter(m => m.role === "guest");

  const submitApply = async () => {
    if (applying) return;
    setApplyError("");
    // Resolve identity from every source we have; the server requires a fid.
    const fid = Number(me?.fid) || Number(profile.fid) || 0;
    if (!fid) {
      setApplyError("Couldn't verify your identity. Connect your wallet (top right) or open this app in Farcaster / the Base app to apply.");
      return;
    }
    setApplying(true);
    try {
      const res = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fid,
          username: profile.username || profile.name,
          display_name: profile.name,
          pfp_url: profile.photo,
          pitch: pitch.trim(),
        }),
      });
      if (res.ok) {
        setShowApply(false); setPitch(""); await load();
      } else {
        // Surface the reason instead of failing silently.
        const data = await res.json().catch(() => ({}));
        if (res.status === 409 && data.error === "already a member") {
          setApplyError("You're already a trusted member — no application needed.");
        } else if (res.status === 409) {
          setApplyError("Your application is already pending council review.");
        } else {
          setApplyError(data.error || "Something went wrong. Please try again.");
        }
      }
    } catch (e) {
      console.log("[v0] Error applying:", e);
      setApplyError("Network error. Check your connection and try again.");
    } finally {
      setApplying(false);
    }
  };

  const voteApprove = async (appId) => {
    setBusy(true);
    try {
      await fetch(`/api/applications/${appId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approverFid: me.fid, action: "approve" }),
      });
      await load(); onMeChanged?.();
    } catch (e) { console.log("[v0] Error approving:", e); }
    finally { setBusy(false); }
  };

  const voteReject = async (appId) => {
    setBusy(true);
    try {
      await fetch(`/api/applications/${appId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approverFid: me.fid, action: "reject" }),
      });
      await load();
    } catch (e) { console.log("[v0] Error rejecting:", e); }
    finally { setBusy(false); }
  };

  const memberAction = async (fid, action, role) => {
    setBusy(true);
    try {
      if (action === "remove") {
        await fetch(`/api/members/${fid}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ actorFid: me.fid }),
        });
      } else if (action === "set-role") {
        await fetch(`/api/members/${fid}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ actorFid: me.fid, role }),
        });
      }
      await load();
    } catch (e) { console.log("[v0] Error in member action:", e); }
    finally { setBusy(false); }
  };

  return (
    <>
      <div className="sec-hdr">THE GUILD</div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,marginBottom:16}}>
        {[[`${council.length}`,"COUNCIL"],[`${trusted.length}`,"MEMBERS"],[`${apps.length}`,"PENDING"]].map(([n,l])=>(
          <div key={l} style={{background:"var(--surface)",border:"1px solid var(--border)",borderRadius:10,padding:"12px 8px",textAlign:"center"}}>
            <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:24,color:"var(--accent)",lineHeight:1}}>{n}</div>
            <div style={{fontFamily:"Space Mono,monospace",fontSize:9,color:"var(--muted)",letterSpacing:1,marginTop:2}}>{l}</div>
          </div>
        ))}
      </div>

      {/* Trusted toads can recruit: send an invite directly to a handle */}
      {isTrusted(me.role) && (
        <button className="add-dashed" style={{width:"100%",marginBottom:16}} onClick={()=>setShowInvite(true)}>
          ✉️ INVITE A TOAD
        </button>
      )}

      {/* Guest call-to-action: apply to become a trusted toad */}
      {!isTrusted(me.role) && (
        myApp ? (
          <div className="card" style={{marginBottom:16,textAlign:"center"}}>
            <div style={{fontSize:28,marginBottom:8}}>⏳</div>
            <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:18,color:"var(--accent)",letterSpacing:1}}>APPLICATION PENDING</div>
            <div style={{fontSize:12,color:"var(--text2)",lineHeight:1.5,marginTop:6}}>You have {myApp.approval_count||0} of 3 council approvals. Trusted toads can post links and join voice/video rooms.</div>
          </div>
        ) : (
          <div className="card" style={{marginBottom:16,textAlign:"center"}}>
            <div style={{fontSize:28,marginBottom:8}}>🐸</div>
            <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:18,color:"var(--accent)",letterSpacing:1}}>BECOME A TRUSTED TOAD</div>
            <div style={{fontSize:12,color:"var(--text2)",lineHeight:1.5,margin:"6px 0 12px"}}>Get vetted by 3 council toads (or the Architect) to post links and enter voice/video rooms.</div>
            <button className="btn-p" onClick={()=>{setApplyError("");setShowApply(true);}}>APPLY TO JOIN</button>
          </div>
        )
      )}

      {loading ? (
        <div style={{textAlign:"center",padding:"40px 20px",background:"var(--surface)",border:"1px solid var(--border)",borderRadius:12}}>
          <div style={{fontSize:24,marginBottom:12,animation:"pulse 1.5s infinite"}}>🐸</div>
          <div style={{fontSize:13,color:"var(--text2)"}}>Loading crew...</div>
        </div>
      ) : (
        <>
          {/* Pending applications (visible to council/architect) */}
          {canVet(me.role) && apps.length > 0 && (
            <>
              <div className="sec-hdr">PENDING APPLICATIONS</div>
              {apps.map(app=>(
                <ApplicationCard key={app.id} app={app} me={me} onApprove={voteApprove} onReject={voteReject} getRelativeTime={getRelativeTime}/>
              ))}
            </>
          )}

          {/* Council */}
          <div className="sec-hdr">COUNCIL</div>
          {council.length === 0 ? (
            <div style={{fontSize:12,color:"var(--text2)",padding:"0 0 12px"}}>No council members yet.</div>
          ) : council.map(m=>(
            <MemberRow key={m.fid} m={m} me={me} onAction={memberAction} getRelativeTime={getRelativeTime}/>
          ))}

          {/* Trusted members */}
          <div className="sec-hdr">TRUSTED TOADS</div>
          {trusted.length === 0 ? (
            <div style={{fontSize:12,color:"var(--text2)",padding:"0 0 12px"}}>No trusted members yet.</div>
          ) : trusted.map(m=>(
            <MemberRow key={m.fid} m={m} me={me} onAction={memberAction} getRelativeTime={getRelativeTime}/>
          ))}

          {/* Guests — only the Architect sees the full guest roster for management */}
          {isArchitect(me.role) && guests.length > 0 && (
            <>
              <div className="sec-hdr">GUESTS</div>
              {guests.map(m=>(
                <MemberRow key={m.fid} m={m} me={me} onAction={memberAction} getRelativeTime={getRelativeTime}/>
              ))}
            </>
          )}
        </>
      )}

      {showApply && (
        <div className="overlay" onClick={()=>setShowApply(false)}>
          <div className="smodal" onClick={e=>e.stopPropagation()}>
            <div className="m-handle"/>
            <div style={{padding:"0 16px 14px",borderBottom:"1px solid var(--border)"}}>
              <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:22,letterSpacing:2,color:"var(--accent)"}}>APPLY TO JOIN</div>
              <div style={{fontSize:12,color:"var(--text2)"}}>Tell the council why you want in</div>
            </div>
            <div style={{padding:16}}>
              <textarea value={pitch} onChange={e=>setPitch(e.target.value)} placeholder="What do you build? How will you help the guild?" maxLength={280} style={{width:"100%",minHeight:100,background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:8,padding:"10px 12px",color:"var(--text)",fontSize:13,fontFamily:"DM Sans,sans-serif",resize:"none",outline:"none"}}/>
              {applyError && (
                <div style={{marginTop:10,padding:"9px 12px",borderRadius:8,border:"1px solid var(--danger)",background:"color-mix(in srgb, var(--danger) 10%, transparent)",color:"var(--danger)",fontSize:12,lineHeight:1.5}}>
                  {applyError}
                </div>
              )}
              <button className="btn-p" style={{marginTop:12,opacity:applying?0.6:1}} disabled={applying} onClick={submitApply}>{applying?"SUBMITTING...":"SUBMIT APPLICATION"}</button>
            </div>
            <div style={{height:16}}/>
          </div>
        </div>
      )}

      {showInvite && <InviteModal me={me} onClose={()=>setShowInvite(false)}/>}
    </>
  );
}

// ── ROOMS ─────────────────────────────────────────────────────
function Rooms({ onRoom, me, onGoCrew }) {
  const [showCreate, setShowCreate] = useState(false);
  const [rooms,      setRooms]      = useState([]);
  const trusted = isTrusted(me?.role);

  // Voice/video rooms are restricted to trusted toads.
  if (!trusted) {
    return (
      <>
        <div className="sec-hdr">ROOMS</div>
        <div className="locked-card">
          <div style={{fontSize:40,marginBottom:12}}>🔒</div>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:18,color:"var(--accent)",letterSpacing:1,marginBottom:8}}>ROOMS ARE FOR TRUSTED TOADS</div>
          <div style={{fontSize:13,color:"var(--text2)",lineHeight:1.5,marginBottom:16}}>Voice & video rooms unlock once the council vets you. Apply on the Crew page to join the guild.</div>
          <button className="btn-p" style={{width:"auto",padding:"8px 20px"}} onClick={onGoCrew}>BECOME A MEMBER</button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="sec-hdr">ROOMS</div>

      {rooms.length === 0 && (
        <div style={{textAlign:"center",padding:"40px 20px",background:"var(--surface)",border:"1px solid var(--border)",borderRadius:12,marginBottom:12}}>
          <div style={{fontSize:40,marginBottom:12}}>🎙️</div>
          <div style={{fontFamily:"Bebas Neue,sans-serif",fontSize:18,color:"var(--accent)",letterSpacing:1,marginBottom:8}}>NO ACTIVE ROOMS</div>
          <div style={{fontSize:13,color:"var(--text2)",lineHeight:1.5}}>Create a room to start collaborating with your guild</div>
        </div>
      )}

      {rooms.map(r=>(
        <div key={r.id} className="card" style={{display:"flex",alignItems:"center",gap:12,marginBottom:10}}>
          <div style={{fontSize:24}}>{r.type==="video"?"📹":"🎙️"}</div>
          <div style={{flex:1}}>
            <div style={{fontSize:13,fontWeight:600,marginBottom:2}}>{r.name}</div>
            {r.topic&&<div style={{fontSize:11,color:"var(--text2)",marginBottom:3}}>{r.topic}</div>}
            <div style={{fontSize:10,fontFamily:"Space Mono,monospace",color:"var(--muted)"}}>{r.type.toUpperCase()} · JUST CREATED</div>
          </div>
          <button className="btn-p" style={{width:"auto",padding:"7px 14px",fontSize:11}} onClick={onRoom}>JOIN</button>
        </div>
      ))}

      <button className="add-dashed" onClick={()=>setShowCreate(true)}>+ CREATE ROOM</button>
      {showCreate&&<CreateRoomModal onClose={()=>setShowCreate(false)} onCreate={r=>setRooms(rs=>[...rs,{...r,id:Date.now()}])}/>}
    </>
  );
}

// ── ROOT ──────────────────────────────────────────────────────
export default function App() {
  const [tab,      setTab]      = useState("feed");
  const [showRoom, setShowRoom] = useState(false);
  const [showSet,  setShowSet]  = useState(false);
  const [theme,    setTheme]    = useState("dark");
  const [profile,  setProfile]  = useState({name:"Builder",emoji:"🐸",rank:"SPAWN",photo:null,fid:null,username:null});
  const [showCreateRoom, setShowCreateRoom] = useState(false);
  const [activeRoom, setActiveRoom] = useState(null);
  const [fcUser, setFcUser] = useState(null);
  const [mounted, setMounted] = useState(false);
  // The current user's membership record (role, rank). Defaults to guest.
  const [me, setMe] = useState({ fid: null, role: "guest", rank: "SPAWN", points: 0 });
  // Detected host environment: 'base' | 'farcaster' | 'miniapp' | 'web'.
  const [env, setEnv] = useState("web");
  // User override for Base behaviors: 'auto' (follow detection) | 'on' | 'off'.
  const [baseMode, setBaseMode] = useState("auto");
  // Safe-area insets reported by the host (notches / home indicator).
  const [safeArea, setSafeArea] = useState({ top: 0, bottom: 0, left: 0, right: 0 });
  const isMiniApp = env !== "web";
  // Effective Base mode after applying the manual override.
  const baseActive = baseMode === "on" ? true : baseMode === "off" ? false : (env === "base");
  // Wallet session (Sign-In with Ethereum) for web visitors.
  const [walletUser, setWalletUser] = useState(null);

  // Adopt a verified wallet identity: same shape as the Farcaster path.
  const onWalletLogin = async (identity) => {
    setWalletUser(identity);
    const next = {
      name: identity.name,
      fid: identity.fid,
      username: identity.username,
    };
    setProfile(p => ({ ...p, ...next }));
    await syncMe({ ...next, photo: null });
  };

  const onWalletLogout = () => {
    setWalletUser(null);
    clearWalletSession();
    setProfile(p => ({ ...p, fid: null, username: null }));
    setMe({ fid: 0, role: "guest", rank: "SPAWN", points: 0 });
  };

  // Sync identity to the members table and load my role/rank.
  // Web guests (no Farcaster fid) are not members — skip the sync
  // entirely and treat them as guests locally (avoids a 400 on load).
  const syncMe = async (p) => {
    if (!p.fid) {
      setMe({ fid: 0, role: "guest" });
      return;
    }
    try {
      const res = await fetch("/api/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fid: p.fid || 0,
          username: p.username || p.name,
          display_name: p.name,
          pfp_url: p.photo,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        // POST returns { me, role }; flatten into a single record.
        const rec = { ...(data.me || {}), role: data.role || data.me?.role || "guest" };
        setMe(rec);
        // Reflect the server-side activity rank on the visible profile badge.
        setProfile(prev => ({ ...prev, rank: rec.rank || prev.rank }));
      }
    } catch (e) {
      console.log("[v0] Error syncing member:", e);
    }
  };

  const t = THEMES[theme];
  const pending = TASKS_DATA.filter(x=>!x.done).length;

  // Hydrate from localStorage after mount
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("toad_theme");
      if (savedTheme && THEMES[savedTheme]) setTheme(savedTheme);
      const savedProfile = localStorage.getItem("toad_profile");
      // Merge (not replace) so stored cosmetic fields never clobber
      // fid/username hydrated from the Mini App host context.
      if (savedProfile) setProfile(prev => ({ ...prev, ...JSON.parse(savedProfile) }));
      const savedBaseMode = localStorage.getItem("toad_base_mode");
      if (savedBaseMode) setBaseMode(savedBaseMode);
    } catch {}
    setMounted(true);
  }, []);

  // Detect the host environment (Base / Farcaster / web), pull user
  // context, and signal readiness. Works in every environment.
  useEffect(() => {
    const init = async () => {
      let inMiniApp = false;
      try {
        // isInMiniApp resolves false in a plain browser (with a short timeout).
        inMiniApp = await sdk.isInMiniApp();
      } catch {
        inMiniApp = false;
      }

      if (!inMiniApp) {
        // Plain web browser: fully functional, no SDK host to signal.
        setEnv("web");
        // Restore a prior wallet sign-in so web users stay logged in.
        const session = loadWalletSession();
        if (session) {
          setWalletUser(session);
          const next = { name: session.name, fid: session.fid, username: session.username };
          setProfile(p => ({ ...p, ...next }));
          await syncMe({ ...next, photo: null });
        }
        return;
      }

      try {
        const context = await sdk.context;
        // Identify which Mini App host we're in via its clientFid.
        const clientFid = context?.client?.clientFid;
        setEnv(clientFidToEnv(clientFid));
        // Respect device safe-area insets (notch / home indicator).
        if (context?.client?.safeAreaInsets) setSafeArea(context.client.safeAreaInsets);

        if (context?.user) {
          const user = context.user;
          setFcUser(user);
          const next = {
            name: user.displayName || user.username || "Builder",
            photo: user.pfpUrl || null,
            fid: user.fid,
            username: user.username,
          };
          setProfile(p => ({ ...p, ...next }));
          await syncMe(next);
        }
      } catch (e) {
        console.log("[v0] Mini app context error:", e);
        setEnv("miniapp");
      } finally {
        // Hide the host splash screen now that the UI is ready.
        try { await sdk.actions.ready(); } catch {}
      }
    };
    init();
  }, []);

  // For users outside Farcaster (or with a saved profile), sync once mounted.
  useEffect(() => {
    if (mounted && !fcUser) {
      syncMe(profile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  const saveProfile = ({ name, emoji, rank, photo, theme: thm }) => {
    // MERGE cosmetic edits into the existing profile. Never replace the
    // whole object — that wiped fid/username and silently broke every
    // identity-dependent action (apply, post, delete) until reload.
    setProfile(prev => ({ ...prev, name, emoji, rank, photo })); setTheme(thm);
    try{ localStorage.setItem("toad_profile",JSON.stringify({name,emoji,rank,photo})); localStorage.setItem("toad_theme",thm); }catch{}
  };

  return (
    <>
      <style>{buildCss(t)}</style>
      <div className="app">
        <div className="topbar" style={safeArea.top?{paddingTop:`max(12px, ${safeArea.top}px)`}:undefined}>
          <div className="logo">
            <svg width="44" height="44" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
              <ellipse cx="16" cy="19" rx="12" ry="9" fill="#3ab4ff"/>
              <ellipse cx="16" cy="13" rx="9" ry="7" fill="#3ab4ff"/>
              <ellipse cx="10" cy="9" rx="4" ry="4" fill="#5acfff"/>
              <ellipse cx="22" cy="9" rx="4" ry="4" fill="#5acfff"/>
              <circle cx="10" cy="9" r="2" fill="#0a1e38"/>
              <circle cx="22" cy="9" r="2" fill="#0a1e38"/>
              <circle cx="11" cy="8" r=".7" fill="white"/>
              <circle cx="23" cy="8" r=".7" fill="white"/>
              <path d="M12 22 Q16 25 20 22" stroke="#1a6eaa" strokeWidth="1.2" strokeLinecap="round" fill="none"/>
              <ellipse cx="16" cy="21" rx="6" ry="4" fill="#7ad8ff" opacity="0.5"/>
            </svg>
            TOAD BUILD GUILD
          </div>
          <div style={{display:"flex",alignItems:"center",gap:8}}>
            {/* Wallet sign-in for web visitors; hosts provide identity in-app. */}
            {mounted && env === "web" && (
              <WalletConnect connected={walletUser} onLogin={onWalletLogin} onLogout={onWalletLogout}/>
            )}
            <span className={`env-chip ${baseActive?"env-base":`env-${env}`}`} title={`Host: ${ENV_LABEL[env]}${baseActive?" · Base mode on":""}`}>
              {baseActive ? "BASE" : ENV_LABEL[env]}
            </span>
            <div className="avatar-pill" onClick={()=>setShowSet(true)}>
              <div className="avatar-sm">
                {profile.photo?<img src={profile.photo} alt="pfp" style={{width:"100%",height:"100%",objectFit:"cover",borderRadius:"50%"}}/>:profile.emoji}
              </div>
              <span style={{fontSize:12,fontWeight:600,color:"var(--text)"}}>{profile.name}</span>
              <span className={`role-badge ${ROLE_CLASS[me.role]||"role-guest"}`}>{ROLE_LABEL[me.role]||"GUEST"}</span>
            </div>
          </div>
        </div>

        <div className="content">
          {tab==="feed"  && <Feed  onRoom={()=>setShowRoom(true)} profile={profile} me={me} onCreateRoom={()=>setShowCreateRoom(true)} onGoCrew={()=>setTab("crew")}/>}
          {tab==="board" && <Board me={me}/>}
          {tab==="apps"  && <Showcase profile={profile} me={me} onGoCrew={()=>setTab("crew")}/>}
          {tab==="rooms" && <Rooms onRoom={()=>setShowRoom(true)} me={me} onGoCrew={()=>setTab("crew")}/>}
          {tab==="crew"  && <Crew me={me} profile={profile} onMeChanged={()=>syncMe(profile.fid?profile:profile)}/>}
        </div>

        <div className="bottomnav" style={safeArea.bottom?{paddingBottom:`max(16px, ${safeArea.bottom}px)`}:undefined}>
          {[
            {id:"feed",  icon:"📡", label:"FEED"},
            {id:"board", icon:"📋", label:"BOARD", badge:pending},
            {id:"apps",  icon:"🕹️", label:"APPS"},
            {id:"rooms", icon:"🎙️", label:"ROOMS"},
            {id:"crew",  icon:"TOAD", label:"CREW"},
          ].map(n=>(
            <div key={n.id} className={`nav-item${tab===n.id?" active":""}`} onClick={()=>setTab(n.id)}>
              <span className="ni">
                {n.icon==="TOAD"
                  ? <svg width="22" height="22" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <ellipse cx="16" cy="19" rx="12" ry="9" fill="#3ab4ff"/>
                      <ellipse cx="16" cy="13" rx="9" ry="7" fill="#3ab4ff"/>
                      <ellipse cx="10" cy="9" rx="4" ry="4" fill="#5acfff"/>
                      <ellipse cx="22" cy="9" rx="4" ry="4" fill="#5acfff"/>
                      <circle cx="10" cy="9" r="2" fill="#0a1e38"/>
                      <circle cx="22" cy="9" r="2" fill="#0a1e38"/>
                      <circle cx="11" cy="8" r=".7" fill="white"/>
                      <circle cx="23" cy="8" r=".7" fill="white"/>
                      <path d="M12 22 Q16 25 20 22" stroke="#1a6eaa" strokeWidth="1.2" strokeLinecap="round" fill="none"/>
                      <ellipse cx="16" cy="21" rx="6" ry="4" fill="#7ad8ff" opacity="0.5"/>
                    </svg>
                  : n.icon}
              </span>
              <span className="nl">{n.label}</span>
              {n.badge>0&&<div className="nbadge">{n.badge}</div>}
            </div>
          ))}
        </div>

        {showRoom&&<VoiceRoom onClose={()=>{setShowRoom(false);setActiveRoom(null);}} profile={profile} room={activeRoom}/>}
        {showSet&&<Settings profile={profile} theme={theme} env={env} baseMode={baseMode} baseActive={baseActive} onBaseMode={(m)=>{ setBaseMode(m); try{ localStorage.setItem("toad_base_mode",m); }catch{} }} onSave={saveProfile} onClose={()=>setShowSet(false)}/>}
        {showCreateRoom&&<CreateRoomModal onClose={()=>setShowCreateRoom(false)} onCreate={(r)=>{setActiveRoom(r);setShowCreateRoom(false);setShowRoom(true);}}/>}
      </div>
    </>
  );
}
