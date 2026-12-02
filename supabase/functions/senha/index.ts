// "Esqueci a senha" com o app autenticador (Google/Microsoft Authenticator).
// - configurar / confirmar / status: só quem está logado, para o próprio perfil
// - redefinir: na tela de entrada, com o código de 6 números do autenticador
// O segredo do autenticador fica na tabela "recuperacao", que só esta função lê (nem o site enxerga).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const PERFIL_DE: Record<string, string> = { "livia@consultorio-livia.app": "livia", "equipe@consultorio-livia.app": "equipe", "contador@consultorio-livia.app": "contador" };
const NOME: Record<string, string> = { livia: "Dra. Lívia", equipe: "Equipe", contador: "Contador" };
const MAX_TENTATIVAS = 5, BLOQUEIO_MIN = 15;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ---------- TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32enc(bytes: Uint8Array) { let bits = 0, val = 0, out = ""; for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; }
function b32dec(s: string) { const clean = s.replace(/=+$/, "").toUpperCase(); let bits = 0, val = 0; const out: number[] = []; for (const c of clean) { const i = B32.indexOf(c); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } } return new Uint8Array(out); }
async function hotp(secret: string, counter: number) {
  const key = await crypto.subtle.importKey("raw", b32dec(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new ArrayBuffer(8); const dv = new DataView(msg); dv.setUint32(0, Math.floor(counter / 2 ** 32)); dv.setUint32(4, counter >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}
// aceita o código atual e o de 30 s antes/depois (relógio do celular um pouco fora)
async function confere(secret: string, codigo: string, ultimo: number | null) {
  const passo = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) { const p = passo + d; if (ultimo != null && p <= ultimo) continue; if (await hotp(secret, p) === codigo) return p; }
  return null;
}

// ---------- banco (só esta função, com a chave de serviço) ----------
const rest = (path: string, init: RequestInit = {}) => fetch(`${URL_SB}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers || {}) } });
async function linha(perfil: string) { const r = await rest(`recuperacao?perfil=eq.${perfil}&select=*`); const a = await r.json(); return Array.isArray(a) ? a[0] : null; }
async function salvar(perfil: string, campos: Record<string, unknown>) { await rest(`recuperacao?perfil=eq.${perfil}`, { method: "PATCH", body: JSON.stringify({ ...campos, atualizado_em: new Date().toISOString() }) }); }
async function quem(req: Request) {
  const r = await fetch(`${URL_SB}/auth/v1/user`, { headers: { Authorization: req.headers.get("Authorization") ?? "", apikey: ANON } });
  if (!r.ok) return null; const u = await r.json(); const perfil = PERFIL_DE[String(u.email)]; return perfil ? { perfil, id: u.id as string } : null;
}
const senhaBoa = (s: string) => s.length >= 10 && /[a-zA-Z]/.test(s) && /\d/.test(s);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    const acao = String(b.acao || "");

    if (acao === "redefinir") {
      const perfil = String(b.perfil || ""), codigo = String(b.codigo || "").replace(/\D/g, ""), nova = String(b.nova || "");
      if (!NOME[perfil]) return json({ erro: "Escolha o perfil." }, 400);
      if (!senhaBoa(nova)) return json({ erro: "A senha nova precisa de 10 caracteres ou mais, com letras e números." }, 400);
      const l = await linha(perfil);
      if (!l || !l.ativo) return json({ erro: `O "Esqueci a senha" ainda não foi ativado para ${NOME[perfil]}. Peça para quem está logada ativar em Mais.` }, 400);
      if (l.bloqueado_ate && new Date(l.bloqueado_ate) > new Date()) return json({ erro: `Muitas tentativas erradas. Tente de novo em ${BLOQUEIO_MIN} minutos.` }, 429);
      const passo = codigo.length === 6 ? await confere(l.segredo, codigo, l.ultimo_passo) : null;
      if (passo == null) {
        const t = (l.tentativas || 0) + 1;
        await salvar(perfil, t >= MAX_TENTATIVAS ? { tentativas: 0, bloqueado_ate: new Date(Date.now() + BLOQUEIO_MIN * 60000).toISOString() } : { tentativas: t });
        return json({ erro: t >= MAX_TENTATIVAS ? `Código errado. Bloqueado por ${BLOQUEIO_MIN} minutos.` : `Código errado ou vencido. Confira no autenticador (restam ${MAX_TENTATIVAS - t} tentativas).` }, 400);
      }
      const r = await fetch(`${URL_SB}/auth/v1/admin/users/${l.user_id}`, { method: "PUT", headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" }, body: JSON.stringify({ password: nova }) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); return json({ erro: "Não deu para trocar: " + (e.msg || e.message || r.status) }, 500); }
      await salvar(perfil, { tentativas: 0, bloqueado_ate: null, ultimo_passo: passo });
      return json({ ok: true });
    }

    // daqui para baixo: só quem está logado, para o próprio perfil
    const eu = await quem(req);
    if (!eu) return json({ erro: "Entre no app de novo." }, 401);

    if (acao === "status") { const l = await linha(eu.perfil); return json({ ativo: !!(l && l.ativo) }); }

    if (acao === "configurar") {
      const segredo = b32enc(crypto.getRandomValues(new Uint8Array(20)));
      const r = await rest("recuperacao", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ perfil: eu.perfil, user_id: eu.id, segredo, ativo: false, tentativas: 0, bloqueado_ate: null, ultimo_passo: null, atualizado_em: new Date().toISOString() }) });
      if (!r.ok) return json({ erro: "Não deu para preparar: " + r.status }, 500);
      const rotulo = encodeURIComponent(`Consultório Dra. Lívia:${NOME[eu.perfil]}`);
      return json({ segredo, uri: `otpauth://totp/${rotulo}?secret=${segredo}&issuer=${encodeURIComponent("Consultório Dra. Lívia")}&digits=6&period=30` });
    }

    if (acao === "confirmar") {
      const l = await linha(eu.perfil); const codigo = String(b.codigo || "").replace(/\D/g, "");
      if (!l) return json({ erro: "Comece de novo." }, 400);
      const passo = await confere(l.segredo, codigo, null);
      if (passo == null) return json({ erro: "Código não confere. Veja o número atual no autenticador e tente de novo." }, 400);
      await salvar(eu.perfil, { ativo: true, ultimo_passo: passo, tentativas: 0, bloqueado_ate: null });
      return json({ ok: true });
    }

    return json({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    return json({ erro: String((e as Error)?.message || e) }, 500);
  }
});
