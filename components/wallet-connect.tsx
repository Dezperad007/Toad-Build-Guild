"use client";

// Wallet sign-in for web visitors (outside Farcaster / Base app).
// Connect an injected wallet (MetaMask, Coinbase Wallet, Rabby, ...),
// sign a verification message, and adopt the returned guild identity.

import { useEffect, useRef, useState } from "react";

const SESSION_KEY = "toad_wallet_session";

export type WalletIdentity = {
  fid: number;
  username: string;
  name: string;
  address: string;
};

export function loadWalletSession(): WalletIdentity | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s && s.fid && s.address) return s;
  } catch {}
  return null;
}

export function clearWalletSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {}
}

export default function WalletConnect({
  connected,
  onLogin,
  onLogout,
}: {
  connected: WalletIdentity | null;
  onLogin: (identity: WalletIdentity) => void;
  onLogout: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close the menu on outside taps.
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
    };
  }, [menuOpen]);

  const connect = async () => {
    setError("");
    const eth = (window as any).ethereum;
    if (!eth) {
      setError("No wallet found. Install MetaMask or Coinbase Wallet, or open in the Base app.");
      return;
    }
    setBusy(true);
    try {
      const accounts: string[] = await eth.request({ method: "eth_requestAccounts" });
      const address = accounts?.[0];
      if (!address) throw new Error("no account");

      // Fetch a fresh message to sign, then sign it.
      const msgRes = await fetch(`/api/auth/wallet?address=${address}`);
      const { message } = await msgRes.json();
      const signature: string = await eth.request({
        method: "personal_sign",
        params: [message, address],
      });

      // Verify server-side and receive the guild identity.
      const res = await fetch("/api/auth/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, message, signature }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "verification failed");

      const identity: WalletIdentity = {
        fid: data.fid,
        username: data.username,
        name: data.display_name,
        address,
      };
      try {
        localStorage.setItem(SESSION_KEY, JSON.stringify(identity));
      } catch {}
      onLogin(identity);
    } catch (e: any) {
      // 4001 = user rejected the request.
      if (e?.code !== 4001) {
        setError(e?.message === "verification failed" ? "Verification failed. Try again." : "Couldn't connect. Try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const disconnect = () => {
    clearWalletSession();
    setMenuOpen(false);
    onLogout();
  };

  if (connected) {
    return (
      <div ref={wrapRef} style={{ position: "relative" }}>
        <button
          onClick={() => setMenuOpen((v) => !v)}
          title={connected.address}
          style={{
            display: "flex", alignItems: "center", gap: 5, padding: "4px 9px", borderRadius: 8,
            border: "1px solid var(--accent)", background: "color-mix(in srgb, var(--accent) 10%, transparent)",
            color: "var(--accent)", fontFamily: "'Space Mono',monospace", fontSize: 10, fontWeight: 700,
            letterSpacing: 0.5, cursor: "pointer", whiteSpace: "nowrap",
          }}
        >
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--accent)", flexShrink: 0 }} />
          {connected.username}
        </button>
        {menuOpen && (
          <div
            style={{
              position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 60, minWidth: 160,
              background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10,
              boxShadow: "0 8px 24px rgba(0,0,0,.45)", overflow: "hidden",
            }}
          >
            <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", fontSize: 10, fontFamily: "'Space Mono',monospace", color: "var(--text2)", wordBreak: "break-all" }}>
              {connected.address}
            </div>
            <button
              onClick={disconnect}
              style={{ display: "block", width: "100%", padding: "10px 12px", background: "none", border: "none", color: "var(--danger)", fontSize: 12, fontWeight: 600, textAlign: "left", cursor: "pointer" }}
            >
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <button
        onClick={connect}
        disabled={busy}
        style={{
          display: "flex", alignItems: "center", gap: 5, padding: "4px 9px", borderRadius: 8,
          border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text)",
          fontFamily: "'Space Mono',monospace", fontSize: 10, fontWeight: 700, letterSpacing: 0.5,
          cursor: "pointer", whiteSpace: "nowrap", opacity: busy ? 0.6 : 1,
        }}
      >
        {busy ? "SIGNING…" : "CONNECT"}
      </button>
      {error && (
        <div
          style={{
            position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 60, width: 210,
            background: "var(--surface)", border: "1px solid var(--danger)", borderRadius: 10,
            padding: "9px 11px", color: "var(--danger)", fontSize: 11, lineHeight: 1.45,
            boxShadow: "0 8px 24px rgba(0,0,0,.45)",
          }}
          onClick={() => setError("")}
        >
          {error}
        </div>
      )}
    </div>
  );
}
