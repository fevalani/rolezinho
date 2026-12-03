import type { VercelRequest, VercelResponse } from "@vercel/node";
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import {
  getAuthenticatedUser,
  getSupabaseAdmin,
  expectedOrigins,
  rpID,
} from "./_shared";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const user = await getAuthenticatedUser(req);
    if (!user) return res.status(401).json({ error: "Usuário não autenticado" });

    const { credential, challengeId, friendlyName } = req.body ?? {};
    if (!credential || typeof challengeId !== "string" || !challengeId) {
      return res.status(400).json({ error: "Dados inválidos" });
    }

    // Consome o desafio deste usuário em uma única operação.
    const { data: challengeRow, error: challengeErr } = await supabaseAdmin
      .from("webauthn_challenges")
      .delete()
      .eq("id", challengeId)
      .eq("user_id", user.id)
      .gt("expires_at", new Date().toISOString())
      .select("challenge")
      .maybeSingle();

    if (challengeErr || !challengeRow) {
      return res.status(400).json({ error: "Chave expirada ou inválida" });
    }

    const verification = await verifyRegistrationResponse({
      response: credential,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: rpID,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      return res.status(400).json({ error: "Chave expirada ou inválida" });
    }

    const { credential: cred, credentialDeviceType, credentialBackedUp } =
      verification.registrationInfo;

    const { error: insertError } = await supabaseAdmin
      .from("user_passkeys")
      .insert({
        id: cred.id,
        user_id: user.id,
        public_key: Buffer.from(cred.publicKey).toString("base64"),
        counter: cred.counter,
        transports: cred.transports ?? [],
        device_type: credentialDeviceType,
        backed_up: credentialBackedUp,
        friendly_name:
          typeof friendlyName === "string" && friendlyName.trim()
            ? friendlyName.trim().slice(0, 60)
            : "Dispositivo",
      });

    if (insertError) {
      console.error("register-verify: falha ao salvar", insertError);
      return res.status(500).json({ error: "Erro ao salvar chave de segurança" });
    }

    return res.status(200).json({ verified: true });
  } catch (err) {
    console.error("register-verify:", err);
    return res.status(400).json({ error: "Chave expirada ou inválida" });
  }
}