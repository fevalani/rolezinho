import type { VercelRequest, VercelResponse } from "@vercel/node";
import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { getSupabaseAdmin, rpID } from "./_shared";

export default async function handler(req: VercelRequest, res: VercelResponse) {
    if (req.method !== "POST") {
        return res.status(405).json({ error: "Método não permitido" });
    }

    try {
        const supabaseAdmin = getSupabaseAdmin();

        await supabaseAdmin
            .from("webauthn_challenges")
            .delete()
            .lt("expires_at", new Date().toISOString());

        const options = await generateAuthenticationOptions({
            rpID,
            userVerification: "required",
        });

        const { data: challengeRow, error } = await supabaseAdmin
            .from("webauthn_challenges")
            .insert({
                challenge: options.challenge,
                expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
            })
            .select("id")
            .single();

        if (error || !challengeRow) {
            console.error(error);
            return res
                .status(500)
                .json({ error: "Erro ao realizar login com chave de acesso" });
        }

        return res.status(200).json({ options, challengeId: challengeRow.id });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: "Erro interno" });
    }
}