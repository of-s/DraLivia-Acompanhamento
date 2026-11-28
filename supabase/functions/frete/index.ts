// Cotação de frete na SuperFrete.
// O token fica guardado no Supabase (Edge Functions → Secrets → SUPERFRETE_TOKEN), nunca no site.
// Só as duas contas do consultório podem usar. O CEP da paciente não é guardado em lugar nenhum.
// Origem = CEP da paciente (ela envia o kit); destino = Caixa Postal da Dra.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PERMITIDOS = ["livia@consultorio-livia.app", "equipe@consultorio-livia.app"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const so = (v: unknown) => String(v ?? "").replace(/\D/g, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // quem está pedindo?
    const auth = req.headers.get("Authorization") ?? "";
    const u = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
      headers: { Authorization: auth, apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "" },
    });
    if (!u.ok) return json({ erro: "Entre no app de novo para calcular o frete." }, 401);
    const user = await u.json();
    if (!PERMITIDOS.includes(String(user.email))) return json({ erro: "Sem permissão." }, 403);

    const token = Deno.env.get("SUPERFRETE_TOKEN");
    if (!token) return json({ erro: "Falta cadastrar o token da SuperFrete no Supabase (SUPERFRETE_TOKEN).", semToken: true }, 500);

    const b = await req.json();
    const de = so(b.cep_origem || Deno.env.get("CEP_ORIGEM")), para = so(b.cep_destino);
    if (de.length !== 8) return json({ erro: "O CEP da paciente precisa ter 8 números." }, 400);
    if (para.length !== 8) return json({ erro: "Falta o CEP de destino (Caixa Postal da Dra.)." }, 400);
    const valor = Number(b.valor) || 0;
    const corpo = {
      from: { postal_code: de },
      to: { postal_code: para },
      services: String(b.servicos || "1,2,17"), // 1 = PAC, 2 = SEDEX, 17 = Mini Envios
      options: { own_hand: false, receipt: false, insurance_value: valor, use_insurance_value: valor > 0 },
      package: {
        height: Number(b.altura) || 2,
        width: Number(b.largura) || 11,
        length: Number(b.comprimento) || 16,
        weight: Number(b.peso) || 0.3,
      },
    };
    const base = Deno.env.get("SUPERFRETE_URL") || "https://api.superfrete.com";
    const r = await fetch(`${base}/api/v0/calculator`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "User-Agent": "AcompanhamentoConsultorio/1.0",
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify(corpo),
    });
    const txt = await r.text();
    let data: any; try { data = JSON.parse(txt); } catch { data = txt; }
    if (!r.ok) {
      const msg = (data && (data.message || data.error || (data.errors && JSON.stringify(data.errors)))) || `erro ${r.status}`;
      return json({ erro: `A SuperFrete recusou: ${msg}` }, 502);
    }
    const lista = (Array.isArray(data) ? data : (data?.data ?? data?.services ?? [])).map((s: any) => ({
      nome: s.name ?? s.service ?? "",
      empresa: s.company?.name ?? "",
      preco: s.price != null ? Number(s.price) : (s.custom_price != null ? Number(s.custom_price) : null),
      prazo: s.delivery_time ?? s.delivery_range?.max ?? null,
      erro: s.error || (s.has_error ? "indisponível" : null),
    }));
    return json({ opcoes: lista });
  } catch (e) {
    return json({ erro: String((e as Error)?.message || e) }, 500);
  }
});
