"use client";

// Wallet sign-in for web visitors (outside Farcaster / Base app).
// Connect an injected wallet (MetaMask, Coinbase Wallet, Rabby, ...),
// sign a verification message, and adopt the returned guild identity.
//
// NOTE (April 2026): the Base app no longer supports the Farcaster Mini
// App SDK — it loads sites as standard web apps in its in-app browser
// and injects a plain EIP-1193 provider. So this component must handle:
//   1. Farcaster hosts        → sdk.wallet.getEthereumProvider()
//   2. Base app / dapp browsers → injected window.ethereum (or variants)
//   3. Desktop extensions       → window.ethereum
//   4. Plain mobile browsers    → deep-link picker into wallet apps

import { useEffect, useRef, useState } from "react";
import { sdk } from "@farcaster/miniapp-sdk";

// Resolve the best available EIP-1193 provider for this environment.
async function resolveProvider(): Promise<any | null> {
  // 1) Real Farcaster mini app host: use the SDK's provider — but guard
  //    with isInMiniApp() first; without a host bridge these calls hang.
  try {
    const inHost = await sdk.isInMiniApp();
    if (inHost) {
      const p = await sdk.wallet.getEthereumProvider();
      if (p) return p;
    }
  } catch {}

  // 2) Injected providers (Base app in-app browser, Coinbase Wallet,
  //    MetaMask mobile dapp browser, desktop extensions, Rabby, ...).
  const w = window as any;
  let eth = w.ethereum || w.coinbaseWalletExtension || null;
  // Some environments expose multiple providers behind window.ethereum.
  if (eth?.providers?.length) {
    eth =
      eth.providers.find((p: any) => p.isCoinbaseWallet || p.isBase) ||
      eth.providers.find((p: any) => p.isMetaMask) ||
      eth.providers[0];
  }
  return eth;
}

// Hex-encode a UTF-8 string for personal_sign — some in-app providers
// (including Base's webview) reject plain-text message params.
function toHex(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let hex = "0x";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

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
  // Mobile browsers have no injected provider — offer wallet-app deep links.
  const [pickerOpen, setPickerOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close menus on outside taps.
  useEffect(() => {
    if (!menuOpen && !pickerOpen) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
    };
  }, [menuOpen, pickerOpen]);

  const connect = async () => {
    setError("");
    setPickerOpen(false);
    setBusy(true);
    let eth: any = null;
    try {
      eth = await resolveProvider();
    } catch {}
    if (!eth) {
      setBusy(false);
      const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
      if (isMobile) {
        // No injected provider in a plain mobile browser. Deep-link into a
        // wallet app's dapp browser, where a provider exists.
        setPickerOpen(true);
      } else {
        setError("No wallet found. Install the MetaMask or Coinbase Wallet browser extension, then reload.");
      }
      return;
    }
    try {
      const accounts: string[] = await eth.request({ method: "eth_requestAccounts" });
      const address = accounts?.[0];
      if (!address) throw new Error("No account returned by wallet");

      // Fetch a fresh message to sign, then sign it. The message is
      // hex-encoded for compatibility with in-app webview providers
      // (Base app, Coinbase Wallet) that reject plain-text params.
      const msgRes = await fetch(`/api/auth/wallet?address=${address}`);
      const { message } = await msgRes.json();
      let signature: string;
      try {
        signature = await eth.request({
          method: "personal_sign",
          params: [toHex(message), address],
        });
      } catch (signErr: any) {
        // A few older providers only accept plain text — retry once.
        if (signErr?.code === 4001) throw signErr;
        signature = await eth.request({
          method: "personal_sign",
          params: [message, address],
        });
      }

      // Verify server-side and receive the guild identity.
      const res = await fetch("/api/auth/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, message, signature }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");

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
      // 4001 = user rejected the request; not an error worth showing.
      if (e?.code !== 4001) {
        const detail = typeof e?.message === "string" && e.message.length < 120 ? e.message : "Unexpected error";
        setError(`Couldn't connect: ${detail}`);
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
      {pickerOpen && (
        <div
          style={{
            position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 60, width: 230,
            background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10,
            boxShadow: "0 8px 24px rgba(0,0,0,.45)", overflow: "hidden",
          }}
        >
          <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", fontSize: 11, color: "var(--text2)", lineHeight: 1.45 }}>
            Open this site inside your wallet app to connect:
          </div>
          {[
            ["MetaMask", `https://metamask.app.link/dapp/${typeof window !== "undefined" ? window.location.host + window.location.pathname : ""}`],
            ["Coinbase Wallet", `https://go.cb-w.com/dapp?cb_url=${typeof window !== "undefined" ? encodeURIComponent(window.location.href) : ""}`],
            ["Trust Wallet", `https://link.trustwallet.com/open_url?coin_id=60&url=${typeof window !== "undefined" ? encodeURIComponent(window.location.href) : ""}`],
          ].map(([name, href]) => (
            <a
              key={name}
              href={href}
              rel="noopener noreferrer"
              style={{
                display: "block", padding: "11px 12px", borderBottom: "1px solid var(--border)",
                color: "var(--text)", fontSize: 12, fontWeight: 600, textDecoration: "none",
              }}
            >
              {name} →
            </a>
          ))}
          <button
            onClick={() => setPickerOpen(false)}
            style={{ display: "block", width: "100%", padding: "10px 12px", background: "none", border: "none", color: "var(--text2)", fontSize: 11, textAlign: "left", cursor: "pointer" }}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
