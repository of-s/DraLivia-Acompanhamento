// Botão "Atualizar com a planilha" (aba Notas fiscais).
// Lê a planilha de NF do Google (por um Apps Script publicado nela, protegido por um código secreto)
// e compara com as notas do app:
//  - nota com nº na planilha que o app ainda não tem: se havia o pedido pendente no app, dá baixa (vira emitida);
//    se não havia, entra como emitida;
//  - linha sem nº (pedido) que o app não tem: entra como pedido pendente.
// acao "ver" só mostra o que vai mudar; acao "aplicar" grava. Só a Dra. e a equipe podem usar.
// Publicada com verify_jwt = false (como a "senha"): o login é conferido aqui dentro, em /auth/v1/user.
// Link do Apps Script e código secreto: tabela config_privada (planilha_url, planilha_token), sem acesso pelo site.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const PODE: Record<string, string> = { "livia@consultorio-livia.app": "Dra. Lívia", "equipe@consultorio-livia.app": "Equipe" };

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const rest = (path: string, init: RequestInit = {}) => fetch(`${URL_SB}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=minimal", ...(init.headers || {}) } });

// lê tudo, de 1000 em 1000 (limite do servidor)
async function todos<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += 1000) { const a = await (await rest(path, { headers: { Range: `${i}-${i + 999}` } })).json(); if (!Array.isArray(a)) throw new Error("Não consegui ler o app: " + JSON.stringify(a).slice(0, 150)); // nunca segue com lista vazia (duplicaria tudo)
    out.push(...a); if (a.length < 1000) break; }
  return out;
}
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
// nome sem anotações (ex.: "Fulana (nota pendente)", "Fulana - ", "Fulana Cpf 000...")
const chaveNome = (s: unknown) => norm(s).replace(/\(.*?\)/g, " ").replace(/\bcpf\b.*$/, " ").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
// nº da nota: "NF 1546", "1301", "1301/1302", "NF 1569 (Cancelada) - NF 1571" (a cancelada não conta).
// Só pega número com "NF" na frente ou célula só de números: assim CPF de pagador ("Fulano // 127.493...") não vira nº de nota.
const numerosNF = (s: unknown) => {
  const t = String(s ?? "").replace(/(nf\s*)?\d{3,6}\s*\(?\s*cancelad[ao]\s*\)?/gi, " ");
  if (/virou|substitu|trocad/i.test(t)) { const u = t.match(/\d{3,6}/g); return u ? [u[u.length - 1]] : []; } // "NF 1464 virou 1482": vale a nova
  const comNF = [...t.matchAll(/\bnf\s*[nº°.:-]*\s*(\d{3,6})\b/gi)].map(m => m[1]);
  if (comNF.length) return comNF;
  return /^[\s\d\/,;e-]+$/i.test(t) ? (t.match(/\d{3,6}/g) || []) : [];
};
const PROC = {
  analise: "Análise Microscópica do Conteúdo Vaginal", sinal: "Sinal para Agendamento de Consulta", tele: "Consulta Ginecológica (Telemedicina)",
  kit: "Consulta Ginecológica + Disponibilização de kit Coleta", acomp: "Consulta Ginecológica (Acompanhamento Ginecológico com Avaliação Microscópica do Conteúdo Vaginal)",
  exame: "Consulta Ginecológica (Exame Microscópico do Conteúdo Vaginal)", consulta: "Consulta Ginecológica",
};
function canonProc(p: string) {
  const n = norm(p); if (!n) return "Não informado na planilha";
  if (/^analise/.test(n)) return PROC.analise; if (/^sinal/.test(n)) return PROC.sinal; if (/telemedicina|on-?line/.test(n)) return PROC.tele;
  if (/kit/.test(n)) return PROC.kit; if (/acompanhamento/.test(n)) return PROC.acomp; if (/microsc/.test(n)) return PROC.exame; if (/^consulta/.test(n)) return PROC.consulta;
  return p.trim();
}
const mesmoNome = (a: string, b: string) => !!a && !!b && (a === b || (a.length >= 8 && b.length >= 8 && (a.startsWith(b) || b.startsWith(a))));
// "parecido": mesmo primeiro nome e mais um sobrenome em comum (ou o nome inteiro quase igual, ex.: Santoa/Santos).
// Não é certeza (pode ser outra pessoa com o mesmo nome): serve só para avisar na prévia e vir desmarcado.
const PART = new Set(["da", "de", "do", "das", "dos", "e", "di", "du"]);
const palavras = (k: string) => k.split(" ").filter(w => w && !PART.has(w));
function quaseIgual(a: string, b: string) { // no máximo 2 letras diferentes
  if (Math.abs(a.length - b.length) > 2) return false;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const at = [i]; for (let j = 1; j <= b.length; j++) at[j] = Math.min(ant[j] + 1, at[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); ant = at; }
  return ant[b.length] <= 2;
}
const parecido = (a: string, b: string) => { if (mesmoNome(a, b) || (a.length >= 10 && quaseIgual(a, b))) return true;
  const A = palavras(a), B = palavras(b); return A.length > 0 && B.length > 0 && A[0] === B[0] && A.slice(1).some(w => w.length > 2 && B.slice(1).includes(w)); };

type Linha = { aba: string; linha: number; data: string; nome: string; proc: string; valor: number | null; status: string; nf: string; obs: string; kit?: number | null; valorTxt?: string };
// "740 + 300" na planilha chega como 740300 (o Apps Script tira o "+"). Separa de volta em consulta + kit, sem somar.
// Só quando há um jeito único de separar em dois valores de R$ 100 a R$ 2.000; senão fica sem valor, para conferir.
function separaValor(v: number): [number, number] | null {
  const s = String(Math.round(v)), ops: [number, number][] = [];
  for (let i = 3; i <= s.length - 3; i++) { const a = +s.slice(0, i), b = s.slice(i); if (b[0] !== "0" && a >= 100 && a <= 2000 && +b >= 100 && +b <= 2000) ops.push([a, +b]); }
  return ops.length === 1 ? ops[0] : null;
}
type Nota = { id: string; nome: string; procedimento: string; valor: number | null; data_consulta: string | null; status: string; numero_nf: string | null; paciente_id: string | null; nome_planilha: string | null };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const u = await fetch(`${URL_SB}/auth/v1/user`, { headers: { Authorization: req.headers.get("Authorization") ?? "", apikey: ANON } });
    const email = u.ok ? String((await u.json()).email) : "", quem = PODE[email];
    if (!quem) return json({ erro: "Só a Dra. e a equipe podem atualizar com a planilha." }, 403);
    const b = await req.json().catch(() => ({}));
    const aplicar = b.acao === "aplicar";
    const escolhidos: Set<string> | null = Array.isArray(b.escolhidos) ? new Set(b.escolhidos.map(String)) : null;

    // link e código ficam na tabela config_privada (só esta função lê) ou nos segredos da função
    const rc = await rest("config_privada?select=chave,valor&chave=in.(planilha_url,planilha_token)");
    if (!rc.ok) return json({ erro: "Não consegui ler a configuração da planilha: " + (await rc.text()).slice(0, 150) }, 500);
    const cfg: { chave: string; valor: string }[] = await rc.json().catch(() => []);
    const de = (k: string) => (Array.isArray(cfg) ? cfg.find(c => c.chave === k)?.valor : undefined);
    const URL_PL = de("planilha_url") || Deno.env.get("PLANILHA_URL"), TOKEN = de("planilha_token") || Deno.env.get("PLANILHA_TOKEN");
    if (!URL_PL || !TOKEN) return json({ erro: "A planilha ainda não foi ligada ao app (falta o link do Apps Script)." }, 400);
    const r = await fetch(`${URL_PL}${URL_PL.includes("?") ? "&" : "?"}token=${encodeURIComponent(TOKEN)}`, { redirect: "follow" });
    const txt = await r.text(); let pl: { linhas?: Linha[]; erro?: string; abas?: { aba: string; lida: boolean; linhas?: number; motivo?: string }[] };
    try { pl = JSON.parse(txt); } catch { return json({ erro: "A planilha não respondeu direito. Confira se o Apps Script está publicado (Implantar → App da Web, acesso: qualquer pessoa)." }, 502); }
    if (pl.erro || !Array.isArray(pl.linhas)) return json({ erro: "Planilha: " + (pl.erro || "resposta inesperada") }, 502);
    // guarda a última leitura (tabela privada, sem acesso pelo site) para conferir depois o que veio de cada aba
    await rest("config_privada?on_conflict=chave", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ chave: "planilha_ultima_leitura", valor: JSON.stringify({ abas: pl.abas || null, linhas: pl.linhas }), atualizado_em: new Date().toISOString() }) }).catch(() => null);

    const notas: Nota[] = await todos<Nota>("notas?select=id,nome,procedimento,valor,data_consulta,status,numero_nf,paciente_id,nome_planilha&order=id");
    const pacs: { id: string; nome: string }[] = await todos<{ id: string; nome: string }>("pacientes?select=id,nome&order=id");
    const pacPorNome = new Map<string, string | null>();
    for (const p of pacs) { const k = chaveNome(p.nome); pacPorNome.set(k, pacPorNome.has(k) ? null : p.id); }

    const nfsNoApp = new Set<string>(); for (const n of notas) for (const x of numerosNF(n.numero_nf)) nfsNoApp.add(x);
    const visto = new Set<string>();
    const baixas: { id: string; nf: string; l: Linha }[] = [], novasEmit: Linha[] = [], novosPed: Linha[] = [];
    const usadas = new Set<string>();
    const kNota = new Map<string, string>(); for (const n of notas) kNota.set(n.id, chaveNome(n.nome)); // calcula uma vez só
    // o nome como estava na planilha fica guardado na nota: se depois o nome for arrumado no app, a nota continua reconhecida
    const kPlan = new Map<string, string>(); for (const n of notas) if (n.nome_planilha) kPlan.set(n.id, chaveNome(n.nome_planilha));
    const pidL = (l: Linha) => pacPorNome.get(chaveNome(l.nome)) || null;
    const mesmaPessoa = (l: Linha, n: Nota) => { const k = chaveNome(l.nome); return mesmoNome(k, kNota.get(n.id)!) || (kPlan.has(n.id) && kPlan.get(n.id) === k) || (!!n.paciente_id && pidL(l) === n.paciente_id); };
    const casa = (l: Linha, n: Nota) => mesmaPessoa(l, n) && (l.valor == null || n.valor == null || Number(n.valor) === l.valor) && (!l.data || !n.data_consulta || n.data_consulta === l.data);

    for (const l of pl.linhas) {
      if (!l || !String(l.nome || "").trim()) continue;
      if (l.valor != null && l.valor >= 10000) { // ex.: "740 + 300" (consulta + kit) chega como 740300
        const sp = separaValor(l.valor), kit = /kit/i.test(l.proc || "");
        l.valorTxt = sp ? `${sp[0]} + ${sp[1]}` : "";
        if (sp && kit) { l.valor = sp[0]; l.kit = sp[1]; } else l.valor = null; // sem kit no procedimento: deixa sem valor para conferir
      }
      // o contador às vezes escreve o nº na coluna Status ("NF 1522"): vale também
      if (!numerosNF(l.nf).length && numerosNF(l.status).length) l.nf = String(l.status).trim();
      const nums = numerosNF(l.nf);
      const k = (nums.length ? "nf:" + nums.join("/") + "|" : "p:") + chaveNome(l.nome) + "|" + l.data + "|" + l.valor;
      if (visto.has(k)) continue; visto.add(k);
      if (nums.length) {
        // a mesma NF pode valer para duas linhas da paciente (ex.: consulta + análise): dá baixa em cada pedido pendente que casar
        const pend = notas.find(n => n.status === "pendente" && !usadas.has(n.id) && casa(l, n));
        if (pend) { usadas.add(pend.id); baixas.push({ id: pend.id, nf: "NF " + nums.join(" / "), l }); }
        else if (!nums.some(x => nfsNoApp.has(x))) novasEmit.push(l); // nota que o app ainda não tem
        nums.forEach(x => nfsNoApp.add(x));
      } else if (!/emitid/i.test(l.status)) {
        if (notas.some(n => casa(l, n))) continue; // o app já tem esse pedido (ou a nota)
        novosPed.push(l);
      }
    }

    // cada item tem uma chave; na prévia dá para desmarcar o que não deve entrar
    const resumo = (l: Linha) => ({ nome: l.nome, proc: canonProc(l.proc), valor: l.valor, valorTxt: l.valorTxt || "", data: l.data, nf: l.nf, aba: l.aba, linha: l.linha });
    const kB = (x: { id: string }) => "b:" + x.id, kE = (l: Linha) => "e:" + numerosNF(l.nf).join("/"), kP = (l: Linha) => "p:" + l.aba + ":" + l.linha;
    // repetida de verdade (mesma pessoa + valor + data) já ficou de fora acima. Aqui só avisa a "talvez repetida":
    // no MESMO DIA, a mesma pessoa com outro valor, ou um nome parecido (ex.: "Bruna Ottan" × "Bruna Catarina Ottan Bruno").
    // Ter outras notas da pessoa em outros dias é normal e vem marcado.
    const parecidas = (l: Linha) => (l.data ? notas.filter(n => n.data_consulta === l.data && (mesmaPessoa(l, n) || parecido(chaveNome(l.nome), kNota.get(n.id)!))) : []).slice(0, 4)
      .map(n => `${n.nome} · ${n.status === "emitida" ? "NF " + (n.numero_nf || "") : "pendente"} · ${n.valor != null ? "R$ " + Number(n.valor) : "sem valor"}${n.data_consulta ? " · " + n.data_consulta.split("-").reverse().join("/") : ""}`);
    const saida = {
      baixas: baixas.map(x => ({ ...resumo(x.l), nf: x.nf, k: kB(x), marcado: true })),
      emitidas: novasEmit.map(l => ({ ...resumo(l), k: kE(l), marcado: true })),
      pedidos: novosPed.map(l => { const p = parecidas(l); return { ...resumo(l), k: kP(l), parecidas: p, marcado: !p.length }; }),
      lidas: pl.linhas.length,
      abas: Array.isArray(pl.abas) ? pl.abas : null, // quais abas o Apps Script leu e quais pulou (e por quê)
    };
    if (!aplicar) return json(saida);
    const vale = (k: string) => !escolhidos || escolhidos.has(k);

    const agora = new Date().toISOString();
    const pid = (nome: string) => pacPorNome.get(chaveNome(nome)) || null;
    for (const x of baixas.filter(x => vale(kB(x)))) {
      await rest(`notas?id=eq.${x.id}&status=eq.pendente`, { method: "PATCH", body: JSON.stringify({ status: "emitida", numero_nf: x.nf, emitida_em: agora, emitida_por: "planilha" }) });
    }
    const base = (l: Linha) => ({ nome: l.nome.trim(), procedimento: canonProc(l.proc), valor: l.valor, data_consulta: l.data || null, paciente_id: pid(l.nome), importada: true, nome_planilha: l.nome.trim(), origem_planilha: `${l.aba} · linha ${l.linha}`, valor_kit: l.kit ?? null,
      obs: [l.obs, l.valorTxt && `Valor na planilha: ${l.valorTxt}`].filter(Boolean).join(" · ") || null, pedida_por: "Planilha", pedida_em: l.data ? `${l.data}T12:00:00-03:00` : agora, criado_por: email });
    const ins = [
      ...novasEmit.filter(l => vale(kE(l))).map(l => ({ ...base(l), status: "emitida", numero_nf: "NF " + numerosNF(l.nf).join(" / "), emitida_em: l.data ? `${l.data}T12:00:00-03:00` : null, emitida_por: "planilha", valor_conferido: true })),
      ...novosPed.filter(l => vale(kP(l))).map(l => ({ ...base(l), status: "pendente", numero_nf: null, emitida_em: null, emitida_por: null, valor_conferido: false })), // mesmas colunas em todas as linhas
    ];
    for (let i = 0; i < ins.length; i += 200) {
      const rr = await rest("notas", { method: "POST", body: JSON.stringify(ins.slice(i, i + 200)) });
      if (!rr.ok) return json({ erro: "Não consegui gravar: " + (await rr.text()).slice(0, 200) }, 500);
    }
    return json({ ...saida, aplicado: true, gravados: ins.length + baixas.filter(x => vale(kB(x))).length });
  } catch (e) {
    return json({ erro: String((e as Error)?.message || e) }, 500);
  }
});
