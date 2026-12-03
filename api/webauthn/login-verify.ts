import type { VercelRequest, VercelResponse } from "@vercel/node";
import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { getSupabaseAdmin, expectedOrigins, rpID } from "./_shared";

const INVALID = "Chave de acesso inválida ou expirada.";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const { credential, challengeId } = req.body ?? {};
    if (
      typeof credential?.id !== "string" ||
      typeof challengeId !== "string" ||
      !challengeId
    ) {
      return res.status(400).json({ error: "Dados inválidos" });
    }

    // Consome o desafio de login (sem user_id) em uma única operação.
    const { data: challengeRow, error: challengeErr } = await supabaseAdmin
      .from("webauthn_challenges")
      .delete()
      .eq("id", challengeId)
      .is("user_id", null)
      .gt("expires_at", new Date().toISOString())
      .select("challenge")
      .maybeSingle();

    if (challengeErr || !challengeRow) {
      return res.status(400).json({ error: INVALID });
    }

    const { data: passkey } = await supabaseAdmin
      .from("user_passkeys")
      .select("*")
      .eq("id", credential.id)
      .maybeSingle();

    if (!passkey) {
      return res.status(400).json({ error: INVALID });
    }

    const verification = await verifyAuthenticationResponse({
      response: credential,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(Buffer.from(passkey.public_key, "base64")),
        counter: passkey.counter,
        transports: passkey.transports,
      },
    });

    if (!verification.verified) {
      return res.status(401).json({ error: INVALID });
    }

    const { error: counterErr } = await supabaseAdmin
      .from("user_passkeys")
      .update({ counter: verification.authenticationInfo.newCounter })
      .eq("id", passkey.id);

    if (counterErr) {
      console.error("login-verify: falha ao atualizar contador", counterErr);
      return res.status(500).json({ error: "Erro ao realizar login com chave de acesso" });
    }

    const { data: userData, error: userErr } =
      await supabaseAdmin.auth.admin.getUserById(passkey.user_id);

    if (userErr || !userData.user?.email) {
      console.error("login-verify: usuário não encontrado", userErr);
      return res.status(500).json({ error: "Erro ao realizar login com chave de acesso" });
    }

    const { data: linkData, error: linkErr } =
      await supabaseAdmin.auth.admin.generateLink({
        type: "magiclink",
        email: userData.user.email,
      });

    if (linkErr || !linkData.properties?.hashed_token) {
      console.error("login-verify: falha ao gerar link", linkErr);
      return res.status(500).json({ error: "Erro ao realizar login com chave de acesso" });
    }

    return res.status(200).json({
      verified: true,
      token_hash: linkData.properties.hashed_token,
    });
  } catch (err) {
    console.error("login-verify:", err);
    return res.status(400).json({ error: INVALID });
  }
}