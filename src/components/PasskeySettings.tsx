import { useEffect, useState } from "react";
import { useAuth } from "@/lib/AuthContext";
import { isPasskeySupported } from "@/lib/webauthn";
import { supabase } from "@/lib/supabase";

interface UserPasskey {
  id: string;
  friendly_name: string | null;
  created_at: string;
}

export function PasskeySettings() {
  const { user, registerPasskey, removePasskey } = useAuth();
  const [passkeys, setPasskeys] = useState<UserPasskey[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const supportsPasskey = isPasskeySupported() || Boolean(registerPasskey);

  useEffect(() => {
    const loadPasskeys = async () => {
      if (!user) {
        setPasskeys([]);
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from("user_passkeys")
        .select("id, friendly_name, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (error) {
        console.error(error);
        setPasskeys([]);
      } else {
        setPasskeys((data ?? []) as UserPasskey[]);
      }

      setLoading(false);
    };

    loadPasskeys();
  }, [user]);

  const handleRegisterPasskey = async () => {
    if (!registerPasskey) return;

    setStatus("");
    setError("");
    setSubmitting(true);

    const { error: registerError } = await registerPasskey();

    if (registerError) {
      setError(registerError);
    } else {
      setStatus("Chave de acesso criada com sucesso!");
    }

    setSubmitting(false);
  };

  const startRemoval = (passkeyId: string) => {
    setConfirmingId(passkeyId);
    setPassword("");
    setStatus("");
    setError("");
  };

  const cancelRemoval = () => {
    setConfirmingId(null);
    setPassword("");
    setError("");
  };

  const confirmRemoval = async (passkeyId: string) => {
    if (!password) {
      setError("Digite sua senha para confirmar.");
      return;
    }

    setStatus("");
    setError("");
    setRemovingId(passkeyId);

    const { error: passwordError } = await supabase.auth.signInWithPassword({
      email: user?.email ?? "",
      password,
    });

    if (passwordError) {
      setError("Senha incorreta.");
      setRemovingId(null);
      return;
    }

    const { error: removeError } = await removePasskey(passkeyId);

    if (removeError) {
      setError(removeError);
      setRemovingId(null);
      return;
    }

    setPasskeys((current) =>
      current.filter((passkey) => passkey.id !== passkeyId),
    );
    setConfirmingId(null);
    setPassword("");
    setStatus("Chave de acesso removida com sucesso.");
    setRemovingId(null);
  };

  if (loading) {
    return null;
  }

  if (!supportsPasskey) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      <h2
        className="text-xs text-(--text-muted) uppercase tracking-widest font-semibold"
        style={{ fontFamily: "var(--font-display)" }}
      >
        Chaves de acesso
      </h2>

      <p className="text-xs text-(--text-muted) -mt-1">
        Use sua impressão digital, rosto ou PIN para entrar sem senha.
      </p>

      {status && (
        <p className="text-sm text-center py-2 px-3 rounded-lg text-[var(--green)] bg-[rgba(58,186,122,0.08)] border border-[rgba(58,186,122,0.15)]">
          {status}
        </p>
      )}

      {error && (
        <p className="text-sm text-center py-2 px-3 rounded-lg text-(--red) bg-[rgba(196,64,64,0.08)] border border-[rgba(196,64,64,0.15)]">
          {error}
        </p>
      )}

      {passkeys.length === 0 ? (
        <button
          type="button"
          onClick={handleRegisterPasskey}
          disabled={submitting}
          className="w-full py-3 px-6 rounded-lg font-semibold text-(--text-primary) bg-transparent border border-[rgba(201,165,90,0.2)] hover:bg-(--bg-elevated) hover:border-(--gold-dark) transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? "Criando chave..." : "🔐 Criar chave de acesso"}
        </button>
      ) : (
        <div className="flex flex-col gap-3">
          {passkeys.map((passkey) => (
            <div
              key={passkey.id}
              className="flex flex-col gap-2 rounded-lg border border-[rgba(201,165,90,0.12)] bg-[var(--bg-primary)] p-3"
            >
              <div>
                <p className="text-sm font-semibold text-(--text-primary)">
                  {passkey.friendly_name || "Chave de acesso"}
                </p>
                <p className="text-xs text-(--text-muted)">
                  Criada em{" "}
                  {new Date(passkey.created_at).toLocaleDateString("pt-BR")}
                </p>
              </div>

              {confirmingId === passkey.id ? (
                <>
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setError("");
                    }}
                    autoComplete="current-password"
                    placeholder="Confirme sua senha"
                    className="w-full py-3 px-4 bg-[var(--bg-primary)] border border-[rgba(201,165,90,0.12)] rounded-lg text-(--text-primary) outline-none transition-all focus:border-(--gold)"
                  />

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => confirmRemoval(passkey.id)}
                      disabled={removingId === passkey.id || !password}
                      className="flex-1 py-2 rounded-lg font-semibold text-(--red) bg-transparent border border-[rgba(196,64,64,0.3)] hover:bg-[rgba(196,64,64,0.08)] transition-all disabled:opacity-50"
                    >
                      {removingId === passkey.id
                        ? "Removendo..."
                        : "Confirmar"}
                    </button>

                    <button
                      type="button"
                      onClick={cancelRemoval}
                      disabled={removingId === passkey.id}
                      className="flex-1 py-2 rounded-lg font-semibold text-(--text-primary) bg-transparent border border-[rgba(201,165,90,0.2)] hover:bg-(--bg-elevated) transition-all disabled:opacity-50"
                    >
                      Cancelar
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => startRemoval(passkey.id)}
                  className="py-2 rounded-lg font-semibold text-(--red) bg-transparent border border-[rgba(196,64,64,0.3)] hover:bg-[rgba(196,64,64,0.08)] transition-all"
                >
                  Remover
                </button>
              )}
            </div>
          ))}

          <button
            type="button"
            onClick={handleRegisterPasskey}
            disabled={submitting}
            className="w-full py-3 px-6 rounded-lg font-semibold text-(--text-primary) bg-transparent border border-[rgba(201,165,90,0.2)] hover:bg-(--bg-elevated) hover:border-(--gold-dark) transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? "Criando chave..." : "Adicionar chave neste aparelho"}
          </button>
        </div>
      )}
    </div>
  );
}