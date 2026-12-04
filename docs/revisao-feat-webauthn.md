# `feat-webauthn`: estado atual e guia de revisão

Atualizado em 04/12/2026. Branch `feat-webauthn` em `5e36c04`, sincronizada com a `origin/main` (inclui `v0.0.109`).
Substitui o roteiro anterior (que apontava o commit `85761bc`): os passos 1 a 6 já foram aplicados; o histórico foi
reescrito por rebase, então os hashes antigos não existem mais. Números de linha citados no roteiro antigo mudaram.

**Não fazer merge nem `deploy:web` antes de fechar a seção "Pendências antes de publicar".**

Legenda: `[x]` feito (há commit ou teste que comprova) · `[ ]` pendente · `[?]` o autor precisa conferir no código antes.

## Resumo para o revisor

- Passkey (WebAuthn) no site e no APK (plugin Credential Manager), liberado a todas as contas, várias chaves por conta.
- Login sem e-mail (credencial descoberta no aparelho); o desafio é de uso único e consumido de forma atômica.
- Remoção de chave por `id`, exigindo senha confirmada há menos de 5 minutos (claim `amr` do JWT).
- Origens aceitas: a do site, a do APK de release (`android:apk-key-hash:0K3sR5NVfnJdvcaaKTpSazRfa9cqxnybQV4uv0QEmBo`,
  certificado `D0:AD:…:98:1A`) e as extras por ambiente (`WEBAUTHN_EXTRA_ORIGINS`).
- Migration aplicada no Supabase de produção (04/12/2026).
- Plugin Android testado em aparelho com o APK de debug.

## Regras

### Projeto (`CLAUDE.md`)

1. Toda mudança vem com teste em `src/test/`. Bug corrigido ganha um teste que falhava antes.
2. Antes de concluir, tudo verde: `npm test`, `npx tsc -b`, `npm run typecheck:test`, `npx eslint <arquivos alterados>`.
3. Módulo em `src/features/<módulo>/`: tela, `<nome>Service.ts` (único que fala com o Supabase), `<nome>Types.ts`,
   `<nome>Logic.ts` (regra pura).
4. Tela não chama o Supabase direto.
5. Permissão fica no banco ou no servidor (RLS / RPC `SECURITY DEFINER`), nunca só no cliente.
6. Chave de API fora do cliente; usar proxy em `api/`.
7. Mudança de schema vira `.sql` em `supabase/` e fica registrada como pendente até ser rodada.
8. Tela com mais de ~600 linhas é quebrada ao ser mexida.
9. Deploy: `npm run deploy:web`, depois commit e push na `main`. APK só para mudança nativa.

### Segurança

- `SUPABASE_SERVICE_ROLE_KEY` só em `api/` e no ambiente do servidor. Nunca com prefixo `VITE_`, nunca no Git.
- Rota que age em nome do usuário valida o JWT no servidor.
- Função `SECURITY DEFINER` com `search_path` fixo e `REVOKE` para `anon` e `authenticated`.
- Nada de credencial ou token em log. Resposta de erro genérica.
- Nada de segredo, log de build, backup ou URL local no commit.

### Sem custo

- Nenhum serviço pago.
- Nenhum arquivo novo que vire rota em `api/`: a branch está em 11 e o
  [Hobby da Vercel permite 12](https://vercel.com/docs/functions/runtimes#functions-created-per-deployment).
- Nenhum e-mail novo nos fluxos de chave de acesso: o envio padrão do Supabase tem
  [limite baixo por hora para o projeto inteiro](https://supabase.com/docs/guides/auth/rate-limits).

### OTA (obrigatório)

- O APK continua carregando o site publicado. Não editar `capacitor.config.ts` para testar.
- Todo `deploy:web` chega aos APKs antigos: o código web precisa funcionar sem o plugin novo.
- `build:android:bundled` não é para distribuir.

## Decisões fechadas

- **Passkey (WebAuthn)**, com o plugin nativo no APK. Não guarda senha e serve ao site também.
- **Liberado para todas as contas** (login, convite e Perfil), com testes antes de publicar.
- **Várias chaves por conta**, listadas e removidas por aparelho, sem custo.
- A rota de login usa a service role para emitir sessão: a seção 3 é obrigatória.

## Decisão ainda aberta

- [ ] **Contas sem senha.** A remoção exige senha recente; quem criou a conta só com passkey não tem senha. Opções:
  confirmação por OTP no e-mail (consome o limite de e-mails do Supabase) ou bloquear a remoção da **última** chave até
  a conta ter outra forma de entrar. A segunda não usa e-mail. Decidir e cobrir com teste em `remove-passkey`.

## 1. Tirar o que é ambiente local

- [x] Concluído: arquivos de ambiente local revertidos para a versão da `main` (`capacitor.config.ts`,
  `android/gradle.properties`, `vite.config.ts`, `package.json` e lockfile, `LoginPage.tsx`), arquivos indevidos
  removidos (`build-error.txt`, XML de ícone, `WebAuthnWebViewConfig.java`), `androidx.webkit:webkit` fora do
  `build.gradle` e `engines.node` em `>=22`. Dependências do passkey fixadas (`aabc2ad`).
- Dica local: fixar o Java em `%USERPROFILE%\.gradle\gradle.properties` (o build exige JDK 21) e usar `npx vercel dev`
  para servir `/api`.

## 2. Bugs corrigidos

- [x] 2.1 `JSON.parse` duplicado da credencial nativa (`1bd5acd`).
- [?] 2.2 URL da API relativa (`/api/webauthn/...`), sem túnel de ngrok no código publicado. Conferir
  `grep -rn "ngrok" src api` sem resultados.
- [x] 2.3 Botão "Entrar com chave de acesso" no login e botão de envio restaurado (`13fbb8d`).
- [x] 2.4 Passkey só é considerada suportada no app se o plugin `Passkey` estiver registrado (`dfc3a6d`), para o OTA
  não mostrar a tela nova a APKs antigos.
- [x] 2.5 Plugin Android repassa as opções do servidor ao Credential Manager, trata cancelamento e não vaza erro
  interno (`036a51d`, no histórico atual `a23b063`). Testado em aparelho.
- [x] 2.6 Origem de release e origens extras por ambiente (`5b70d80`).
- [?] Conferir em `api/webauthn/_shared.ts` que `releaseAndroidOrigin` usa o hash
  `0K3sR5NVfnJdvcaaKTpSazRfa9cqxnybQV4uv0QEmBo` (e não um marcador) e que `register-verify.ts` usa `expectedOrigins`.
- [?] 2.7 `userVerification: "required"` em `login-options.ts` e `register-options.ts`.
- [?] 2.8 `assetlinks.json`: a versão da branch tem quatro blocos (inclui `get_all_credential_manifest` e
  `save_creds`). O exemplo oficial do Android usa **um** bloco com as duas relações abaixo. Simplificar e remover as
  relações que não se aplicam:

```json
[
  {
    "relation": [
      "delegate_permission/common.handle_all_urls",
      "delegate_permission/common.get_login_creds"
    ],
    "target": {
      "namespace": "android_app",
      "package_name": "com.taverna.amigos",
      "sha256_cert_fingerprints": [
        "D0:AD:EC:47:93:55:7E:72:5D:BD:C6:9A:29:3A:52:6B:34:5F:6B:D7:2A:C6:7C:9B:41:5E:2E:BF:44:04:98:1A"
      ]
    }
  }
]
```

  O arquivo precisa responder `200` com `Content-Type: application/json`, sem redirecionamento. Em 04/12/2026 a
  produção ainda serve a versão **antiga** (um bloco só com `handle_all_urls`); a nova só chega depois do merge e do
  deploy. O `vercel.json` não precisa mudar: a Vercel serve o arquivo real antes de aplicar o rewrite genérico e o
  bloco de `headers` não altera o `Content-Type`.

## 3. Segurança

- [x] 3.1 Desafio de uso único: `delete().eq(...).is/eq("user_id", ...).gt("expires_at", ...).select(...).maybeSingle()`
  em `login-verify.ts` e `register-verify.ts`, com erros genéricos (`221de4d`).
- [x] 3.2 Login sem e-mail: sem parâmetro `email` nem `allowCredentials` (`2041e13`, `1bd5acd`).
- [?] Apagar desafios vencidos antes de inserir, nas duas rotas de opções.
- [x] 3.3 Remoção por `id` com senha confirmada há menos de 5 minutos (`2c086e4`, `667b67b`, testes em `ba107fc`).
- [ ] Conferir num token real (produção) que a claim `amr` vem com `method: "password"` depois do
  `signInWithPassword`. Sem isso a remoção responde 403 para todos.
- [?] 3.4 Respostas genéricas em `api/webauthn/*` e nenhum `console.log` de credencial no `AuthContext.tsx`.
  Conferir: `grep -rn "console.log" src/lib/AuthContext.tsx api/webauthn`. (Durante o teste no aparelho havia logs de
  diagnóstico "Passkey native / browserSupportsWebAuthn"; não podem ir para produção.)
- [x] 3.5 Migration `supabase/webauthn_migration.sql` aplicada no Supabase de produção (04/12/2026).
- [?] Conferir no banco: `webauthn_challenges.user_id` aceita `null`; RLS ativa em `user_passkeys` com policy só de
  `SELECT`; `get_user_id_by_email` removida; nenhuma policy de `DELETE` para o cliente (`df66a77`).

```sql
select column_name, is_nullable from information_schema.columns where table_name = 'webauthn_challenges';
select tablename, rowsecurity from pg_tables where tablename in ('user_passkeys', 'webauthn_challenges');
select tablename, policyname, cmd from pg_policies where tablename in ('user_passkeys', 'webauthn_challenges');
```

## 4. Funcionalidade

- [x] Convite para criar a chave depois do login com e-mail e senha (`2f3e217`), com OTP de 8 dígitos aceito na
  remoção (`a23648b`).
- [x] Várias chaves por conta, listadas e removidas por `id` (`2041e13`).
- [?] Módulo `src/features/passkey/` (`passkeyService.ts`, `passkeyLogic.ts`, `passkeyTypes.ts` e componentes), com o
  código de passkey fora do `AuthContext` (regras 3 e 4). Há um refactor do `AuthContext.tsx` (`ce41511`); confirmar o
  que ficou.
- [?] Convite só aparece com suporte, fora da redefinição de senha, sem chave na conta e sem recusa anterior
  (`rolezinho:passkey-prompt:<userId>`).
- [?] Mensagens traduzidas para cancelamento, chave existente e sem chave no aparelho.

## 5. Testes

Estado em 04/12/2026, sobre `5e36c04`:

- `npx tsc -b` e `npm run build`: sem erros.
- `npx vitest run`: **1695 de 1696 passam**. A falha é `src/test/sudokuGame.test.tsx` ("com o número travado, tocar em
  várias células…"), vem do commit `84dbd8e` da `main`, o código do Sudoku é idêntico nas duas branches
  (`git diff origin/main HEAD -- src/features/sudoku src/test/sudokuGame.test.tsx` vazio) e não envolve passkey.
  Falha de forma consistente; precisa de correção à parte (escolher um dígito com pelo menos duas células abertas).
- [x] Cobertura existente: `webauthn.test.ts` (suporte nativo e plugin registrado), `api.test.ts` (refatorado),
  remoção com confirmação de senha, regressão da policy de `DELETE`, testes do login (`13fbb8d`).
- [?] Rodar também `npm run typecheck:test` e `npx eslint` nos arquivos alterados.
- [?] Conferir cobertura de: desafio vencido, reusado e de outro tipo; origem web e Android aceitas e outra recusada;
  segunda chave; remoção sem senha recente; remoção de chave alheia; Perfil (lista, vazio, erro, adicionar, remover);
  convite (cada condição e recusa lembrada); componentes em `pages.smoke.test.tsx`.

## 6. Documentação

- [x] Guia de revisão e guia de ações da branch (`4aaa5de`, `df84d80`) e backlog (`85761bc` no histórico antigo).
- [?] `docs/backlog.md`: seção "Chave de acesso (passkey)" no lugar da de biometria, com as pendências de produção.
- [?] `docs/estrutura-do-projeto.md`: módulo, rotas, variáveis e plugin.

## Pendências antes de publicar

- [ ] Fechar a decisão de contas sem senha (acima) e o item 2.8 (`assetlinks.json` simplificado).
- [ ] Conferir os itens `[?]` acima e a claim `amr`.
- [ ] Vercel (Production): `SUPABASE_SERVICE_ROLE_KEY`, URL do Supabase, Node 22 ou superior e, se diferirem do
  padrão, `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGIN` e `WEBAUTHN_EXTRA_ORIGINS`.
- [ ] Abrir o PR de `feat-webauthn` para a `main` e pedir a revisão do outro dev. Merge com **squash** (o histórico da
  branch tem 25 MB de backup) e apagar a branch remota.
- [ ] Depois do merge: `npm run deploy:web`, commit e push na `main`; `npm run deploy:android` (há mudança nativa).
- [ ] Validar o `assetlinks.json` em produção:

```powershell
curl.exe -i https://rolezinho-amigos.vercel.app/.well-known/assetlinks.json
curl.exe "https://digitalassetlinks.googleapis.com/v1/assetlinks:check?source.web.site=https://rolezinho-amigos.vercel.app&relation=delegate_permission/common.get_login_creds&target.android_app.package_name=com.taverna.amigos&target.android_app.certificate.sha256_fingerprint=D0:AD:EC:47:93:55:7E:72:5D:BD:C6:9A:29:3A:52:6B:34:5F:6B:D7:2A:C6:7C:9B:41:5E:2E:BF:44:04:98:1A"
```

  Esperado: `200`, `application/json` e `"linked": true`.
- [ ] Teste final no aparelho com o **APK de release** (certificado `D0:AD:…:1A`): cadastrar, sair, entrar só com a
  chave, cancelar o prompt, adicionar segunda chave, remover; criar conta; recuperar senha; abrir um APK antigo e
  confirmar que nada de passkey aparece.

## Como testar no celular (debug)

Com `npx vercel dev` (porta 3001) atrás de um túnel gratuito (PowerShell):

```powershell
$env:CAP_SERVER_URL = "https://SEU-TUNEL"
npm run build
npx cap sync android          # sempre antes do Gradle
cd android; .\gradlew.bat assembleDebug
Remove-Item Env:CAP_SERVER_URL
```

- No `.env.local`: `WEBAUTHN_RP_ID` (domínio do túnel), `WEBAUTHN_ORIGIN` (URL completa) e `WEBAUTHN_EXTRA_ORIGINS`
  (origem da chave debug: `android:apk-key-hash:y_sUca4DUH4PKOEo7qaJPAxg29RMHOr6bbC3sI1APyE`).
- Incluir a impressão da chave debug (`CB:FB:14:71:…:3F:21`) no `assetlinks.json` só localmente. **Não commitar.**
- Se o domínio do túnel for bloqueado pelo Vite, liberar `allowedHosts` por variável de ambiente.
- O build exige JDK 21 (Gradle toolchain). Com Amazon Corretto, apontar `JAVA_HOME` para o 21 e rodar
  `.\gradlew --stop` antes de tentar de novo.

## Já verificado

- Plugin Android testado em aparelho (APK de debug), 04/12/2026.
- `npx tsc -b` e `npm run build` sem erros; 1695 de 1696 testes passam (falha pré-existente do Sudoku, na `main`).
- Migration rodada no Supabase de produção.
- `assetlinks.json` hospedado com `200` e `application/json`; versão com `get_login_creds` ainda não publicada.
- **Não testado:** APK de release assinado, remoção de chave com a claim `amr` real, Vercel com as variáveis de produção.
