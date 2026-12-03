/* eslint-disable react-refresh/only-export-components */
import { clearAllCache } from "@/lib/localCache";
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";
import type { User, Session } from "@supabase/supabase-js";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { Passkey } from "@/plugins/passkey";
import { supabase } from "@/lib/supabase";
import type { Profile } from "@/lib/types";
import { getDefaultDeviceName, isPasskeySupported } from "./webauthn";

// Em produção/web fica vazio (caminho relativo).
// VITE_API_BASE_URL no .env.local (que não vai para o Git).
const API_BASE = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ""
).replace(/\/$/, "");

function parseCredential(raw: unknown): PasskeyCredential | null {
  if (!raw) return null;
  return typeof raw === "string"
    ? (JSON.parse(raw) as PasskeyCredential)
    : (raw as PasskeyCredential);
}

interface AuthErrorLike {
  name?: string;
  message?: string;
  code?: string;
}

const isCancelled = (e: AuthErrorLike | undefined) =>
  e?.name === "NotAllowedError" || e?.code === "CANCELLED";

interface PasskeyCredential {
  id?: string;
  rawId?: string;
  type?: string;
  response?: unknown;
  clientExtensionResults?: unknown;
  authenticatorAttachment?: string;
}

interface AuthErrorLike {
  name?: string;
  message?: string;
}

interface AuthContextValue {
  user: User | null;
  profile: Profile | null;
  session: Session | null;
  loading: boolean;
  /** Papel de admin (vem do banco: função is_app_admin). Só esconde/mostra UI — a RLS é quem protege. */
  isAdmin: boolean;
  /** true enquanto o banco ainda não respondeu se este usuário é admin */
  adminLoading: boolean;
  signIn: (
    email: string,
    password: string,
  ) => Promise<{ error: string | null }>;
  signUp: (
    email: string,
    password: string,
    name: string,
  ) => Promise<{ error: string | null }>;
  /** Envia o e-mail de redefinição de senha (não revela se o e-mail existe). */
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  /** true quando o usuário abriu o link do e-mail de recuperação e ainda precisa definir a nova senha. */
  recovering: boolean;
  /** Encerra o modo de recuperação (após definir a senha nova ou desistir). */
  finishRecovery: () => void;
  signOut: () => Promise<void>;
  updateProfile: (
    updates: Partial<
      Pick<
        Profile,
        | "display_name"
        | "avatar_url"
        | "birthday"
        | "hidden_features"
        | "theme"
        | "home_layout"
      >
    >,
  ) => Promise<void>;
  changePassword: (newPassword: string) => Promise<{ error: string | null }>;
  // Opcionais para não quebrar mocks de testes existentes
  signInWithPasskey?: () => Promise<{ error?: string }>;
  registerPasskey?: (friendlyName?: string) => Promise<{ error?: string }>;
  removePasskey: (passkeyId: string) => Promise<{ error: string | null }>;
  showPasskeyPrompt: boolean;
  setShowPasskeyPrompt: (value: boolean) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovering, setRecovering] = useState(false);
  // Resultado de is_app_admin() e de QUEM ele é (evita mostrar o papel de um usuário para outro)
  const [showPasskeyPrompt, setShowPasskeyPrompt] = useState(false);
  const [adminState, setAdminState] = useState<{ userId: string; value: boolean } | null>(null);

  const syncAppVersion = useCallback(async (userId: string) => {
    try {
      let version: string;
      if (Capacitor.isNativePlatform()) {
        const info = await App.getInfo();
        version = `${info.version} (${info.build}) · web ${import.meta.env.VITE_APP_VERSION ?? "?"}`;
      } else {
        version = `web ${import.meta.env.VITE_APP_VERSION ?? "?"}`;
      }
      await supabase
        .from("profiles")
        .update({
          app_version: version,
          app_last_seen_at: new Date().toISOString(),
        })
        .eq("id", userId);
    } catch {
      // silently ignore — não bloqueia o fluxo de auth
    }
  }, []);

  const fetchProfile = useCallback(
    async (userId: string, email: string, meta?: Record<string, unknown>) => {
      const { data } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .single();

      if (data) {
        setProfile(data as Profile);
        return;
      }

      const displayName =
        (meta?.full_name as string) ||
        (meta?.display_name as string) ||
        email.split("@")[0];

      const { data: created } = await supabase
        .from("profiles")
        .insert({
          id: userId,
          email,
          display_name: displayName,
          avatar_url: null,
          birthday: null,
        })
        .select()
        .single();

      if (created) {
        setProfile(created as Profile);
      }
    },
    [],
  );

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) {
        fetchProfile(s.user.id, s.user.email ?? "", s.user.user_metadata);
        syncAppVersion(s.user.id);
      }
      setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) {
        fetchProfile(s.user.id, s.user.email ?? "", s.user.user_metadata);
        syncAppVersion(s.user.id);
      } else {
        setProfile(null);
      }
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [fetchProfile, syncAppVersion]);

  const userId = user?.id ?? null;

useEffect(() => {
  if (!userId) {
    return;
  }

  let cancelled = false;

  const checkPasskey = async () => {
    const { data, error } = await supabase
      .from("user_passkeys")
      .select("id")
      .eq("user_id", userId);

    if (cancelled) return;

    if (error) {
      console.error(error);
      setShowPasskeyPrompt(false);
      return;
    }

    const hasPasskey = (data ?? []).length > 0;

    setShowPasskeyPrompt(!hasPasskey);
  };

  checkPasskey();

  return () => {
    cancelled = true;
  };
}, [userId]);

  // Pergunta ao banco se o usuário é admin (a regra mora na tabela app_admins).
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    (async () => {
      let value = false;
      try {
        const { data, error } = await supabase.rpc("is_app_admin");
        value = !error && data === true;
      } catch {
        value = false; // sem rede / função ausente: trata como não-admin
      }
      if (alive) setAdminState({ userId, value });
    })();
    return () => {
      alive = false;
    };
  }, [userId]);
  const adminLoading = !!userId && adminState?.userId !== userId;
  const isAdmin = !adminLoading && !!userId && adminState?.value === true;

  // Aplica o tema (claro/escuro) no documento inteiro via atributo — o CSS
  // troca as custom properties de cor num único lugar (global.css).
  useEffect(() => {
    document.documentElement.dataset.theme = profile?.theme ?? "dark";
  }, [profile?.theme]);

  useEffect(() => {
    document.documentElement.dataset.beta = "true";
  }, []);

  const parseJson = useCallback(async (res: Response) => {
    const text = await res.text();
    if (!text) {
      throw new Error(
        `Resposta vazia do servidor (${res.status}) em ${res.url}`,
      );
    }

    try {
      return JSON.parse(text);
    } catch {
      throw new Error(
        `Resposta inválida do servidor (${res.status}): ${text.slice(0, 200)}`,
      );
    }
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) return { error: translateAuthError(error.message) };
    return { error: null };
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, name: string) => {
      const { error, data } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: name, display_name: name },
        },
      });
      if (error) return { error: translateAuthError(error.message) };
      if (data.user && !data.session) {
        return { error: null };
      }
      return { error: null };
    },
    [],
  );

  const resetPassword = useCallback(async (email: string) => {
    // O link do e-mail volta para este mesmo site (no APK, o site carregado por OTA).
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    if (error) return { error: translateAuthError(error.message) };
    return { error: null };
  }, []);

  const finishRecovery = useCallback(() => setRecovering(false), []);

  const signOut = useCallback(async () => {
    setRecovering(false);
    await supabase.auth.signOut();
    clearAllCache();
    setUser(null);
    setProfile(null);
    setSession(null);
  }, []);

  const updateProfile = useCallback(
    async (
      updates: Partial<
        Pick<
          Profile,
          | "display_name"
          | "avatar_url"
          | "birthday"
          | "hidden_features"
          | "theme"
          | "home_layout"
        >
      >,
    ) => {
      if (!user) return;
      const { data } = await supabase
        .from("profiles")
        .update(updates)
        .eq("id", user.id)
        .select()
        .single();
      if (data) setProfile(data as Profile);
    },
    [user],
  );

  const changePassword = useCallback(async (newPassword: string) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return { error: translateAuthError(error.message) };
    return { error: null };
  }, []);

    const signInWithPasskey = useCallback(async (): Promise<{ error?: string }> => {
    try {
      const optRes = await fetch(`${API_BASE}/api/webauthn/login-options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });

      const optData = await parseJson(optRes);

      if (!optRes.ok) {
        return { error: optData.error || "Erro ao iniciar Passkey." };
      }

      let credential: PasskeyCredential | null = null;

      if (Capacitor.isNativePlatform()) {
        const nativeOptions = optData.options.publicKey ?? optData.options;

        const result = await Passkey.authenticate({
          optionsJson: JSON.stringify(nativeOptions),
        });

        credential = parseCredential(result?.credentialJson);
      } else {
        if (!isPasskeySupported()) {
          return { error: "Chave de acesso não suportada neste dispositivo." };
        }

        credential = await startAuthentication({
          optionsJSON: optData.options,
        });
      }

      if (!credential) {
        return { error: "Autenticação cancelada." };
      }

      const verifyRes = await fetch(`${API_BASE}/api/webauthn/login-verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          credential,
          challengeId: optData.challengeId,
        }),
      });

      const verifyData = await parseJson(verifyRes);

      if (!verifyRes.ok || !verifyData.token_hash) {
        return { error: verifyData.error || "Passkey inválida." };
      }

      const { error } = await supabase.auth.verifyOtp({
        token_hash: verifyData.token_hash,
        type: "magiclink",
      });

      if (error) return { error: translateAuthError(error.message) };

      return {};
    } catch (error: unknown) {
      const authError = error as AuthErrorLike;

      if (isCancelled(authError)) {
        return { error: "Autenticação cancelada." };
      }

      return {
        error: authError?.message || "Erro ao entrar com chave de acesso.",
      };
    }
  }, [parseJson]);

  const registerPasskey = useCallback(
    async (friendlyName?: string): Promise<{ error?: string }> => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        
        if (!accessToken) {
          return { error: "Faça login primeiro." };
        }
        
        const optRes = await fetch("/api/webauthn/register-options", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });
        
        const optData = await parseJson(optRes);
        
        if (!optRes.ok) {
          return { error: optData.error || "Erro ao iniciar cadastro." };
        }
        
        let credential: PasskeyCredential | null = null;
        
        if (!credential) {
          return { error: "Cadastro de chave de acesso cancelado."};
        }
        
        if (Capacitor.isNativePlatform()) {
          const nativeOptions =
            optData.options.publicKey ?? optData.options;

          const result = await Passkey.register({
            optionsJson: JSON.stringify(nativeOptions),
          });

          credential = parseCredential(result?.credentialJson);
        } else {
          if (!isPasskeySupported()) {
            return {
              error: "Passkeys não suportadas neste dispositivo.",
            };
          }

          credential = await startRegistration({
            optionsJSON: optData.options,
          });
        }

        const verifyRes = await fetch("/api/webauthn/register-verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            credential,
            challengeId: optData.challengeId,
            friendlyName: friendlyName || getDefaultDeviceName(),
          }),
        });

        const verifyData = await parseJson(verifyRes);

        if (!verifyRes.ok || !verifyData.verified) {
          return { error: verifyData.error || "Erro ao salvar chave de acesso." };
        }

        return {};
      } catch (error: unknown) {
        const authError = error as AuthErrorLike;

        if (isCancelled(authError)) {
          return { error: "Cadastro de chave de acesso cancelado." };
        }

        return {
          error:
            authError?.message ||
            "Erro ao salvar chave de acesso.",
        };
      }
    },
    [parseJson],
  );

  const removePasskey = useCallback(
    async (passkeyId: string): Promise<{ error: string | null }> => {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;

      if (!accessToken) {
        return { error: "Faça login novamente." };
      }

      const response = await fetch("/api/webauthn/remove-passkey", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ id: passkeyId }),
      });

      const text = await response.text();

      if (!text) {
        return {
          error: `Resposta vazia do servidor (${response.status}).`,
        };
      }

      let data: { error?: string };

      try {
        data = JSON.parse(text);
      } catch {
        return {
          error: `Resposta inválida do servidor (${response.status}).`,
        };
      }

      if (!response.ok) {
        return {
          error: data.error || "Erro ao remover a chave de acesso.",
        };
      }

      return { error: null };
    },
    [],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        session,
        loading,
        isAdmin,
        adminLoading,
        showPasskeyPrompt,
        setShowPasskeyPrompt,
        signIn,
        signUp,
        resetPassword,
        recovering,
        finishRecovery,
        signOut,
        updateProfile,
        changePassword,
        signInWithPasskey,
        registerPasskey,
        removePasskey,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

function translateAuthError(msg: string): string {
  const map: Record<string, string> = {
    "Invalid login credentials": "Email ou senha incorretos",
    "Email not confirmed": "Confirme seu email antes de entrar",
    "User already registered": "Este email já está cadastrado",
    "Password should be at least 6 characters":
      "A senha deve ter pelo menos 6 caracteres",
    "Unable to validate email address: invalid format":
      "Formato de email inválido",
    "Signup requires a valid password": "Insira uma senha válida",
    "Email rate limit exceeded": "Muitas tentativas. Aguarde um momento.",
    "For security purposes, you can only request this after":
      "Aguarde antes de tentar novamente",
    "New password should be different from the old password":
      "A nova senha deve ser diferente da anterior",
    "Auth session missing": "Link expirado ou inválido. Peça um novo e-mail.",
  };
  for (const [en, pt] of Object.entries(map)) {
    if (msg.includes(en)) return pt;
  }
  return msg;
}