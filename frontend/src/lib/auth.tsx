"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, refreshSession, setAccessToken } from "./api";

export type Role = "traveler" | "property_manager" | "support_agent" | "admin";
export type User = { id: string; email: string; fullName: string; phone?: string | null; role: Role };

type AuthCtx = {
  user: User | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (input: { email: string; password: string; fullName: string; phone?: string }) => Promise<User>;
  logout: () => Promise<void>;
  setUser: (u: User) => void;
};
const Ctx = createContext<AuthCtx | null>(null);

export const homeFor = (role: Role) => ({ traveler: "/account/bookings", property_manager: "/manager", support_agent: "/support", admin: "/admin" })[role];

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();

  useEffect(() => {
    (async () => {
      if (await refreshSession()) {
        try { setUser(await api<User>("/auth/me")); } catch { /* signed out */ }
      }
      setReady(true);
    })();
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const out = await api<{ user: User; accessToken: string }>("/auth/login", { method: "POST", body: { email, password } });
    setAccessToken(out.accessToken);
    setUser(out.user);
    qc.clear();
    return out.user;
  }, [qc]);

  const register = useCallback(async (input: { email: string; password: string; fullName: string; phone?: string }) => {
    const out = await api<{ user: User; accessToken: string }>("/auth/register", { method: "POST", body: input });
    setAccessToken(out.accessToken);
    setUser(out.user);
    return out.user;
  }, []);

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    setAccessToken(null);
    setUser(null);
    qc.clear();
  }, [qc]);

  return <Ctx.Provider value={{ user, ready, login, register, logout, setUser }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
