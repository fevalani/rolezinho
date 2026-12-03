import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getAuthenticatedUser, getSupabaseAdmin } from "./_shared";

const PASSWORD_CONFIRMATION_WINDOW_SECONDS = 300;

interface AmrClaim {
  method?: string;
  timestamp?: number;
}

function hasRecentPasswordAuthentication(token: string): boolean {
  try {
    const payloadPart = token.split(".")[1];

    if (!payloadPart) {
      return false;
    }

    const payload = JSON.parse(
      Buffer.from(payloadPart, "base64url").toString(),
    ) as { amr?: AmrClaim[] };

    const nowInSeconds = Date.now() / 1000;

    return (payload.amr ?? []).some(
      (entry) =>
        entry.method === "password" &&
        typeof entry.timestamp === "number" &&
        nowInSeconds - entry.timestamp <
          PASSWORD_CONFIRMATION_WINDOW_SECONDS,
    );
  } catch {
    return false;
  }
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  try {
    const user = await getAuthenticatedUser(req);

    if (!user) {
      return res.status(401).json({ error: "Usuário não autenticado" });
    }

    const authorization = req.headers.authorization;

    if (!authorization?.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Usuário não autenticado" });
    }

    const token = authorization.slice(7);

    if (!hasRecentPasswordAuthentication(token)) {
      return res.status(403).json({
        error: "Confirme sua senha para remover a chave.",
      });
    }

    const passkeyId = req.body?.id;

    if (typeof passkeyId !== "string" || !passkeyId) {
      return res.status(400).json({ error: "Chave não informada." });
    }

    const supabaseAdmin = getSupabaseAdmin();

    const { error } = await supabaseAdmin
      .from("user_passkeys")
      .delete()
      .eq("user_id", user.id)
      .eq("id", passkeyId);

    if (error) {
      console.error(error);
      return res.status(500).json({
        error: "Erro ao remover a chave de acesso",
      });
    }

    return res.status(200).json({ removed: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  }
}