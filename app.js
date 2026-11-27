/* Acompanhamento de Pacientes · Dra. Lívia
   Front-end estático. Dados no Supabase (ou em modo demonstração no navegador). */
(() => {
  const CFG = Object.assign({
    nome: "Dra. Lívia", supabaseUrl: "", supabaseAnonKey: "",
    prazoFeedbackHoras: 72, prazoDuvidaHoras: 48, prazoAgendarDias: 7, laminasPorPacote: 3
  }, window.CONSULTORIO || {});
  // Modo: "supabase" (config preenchida), "artefato" (página do Claude, banco compartilhado) ou "demo"
  let MODO = "demo";
  const H = 3600e3, D = 24 * H;
  const TABELAS = ["pacientes", "pacotes", "laminas", "tarefas"];

  /* ================= utilidades ================= */
  const $ = (s, el = document) => el.querySelector(s);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const so = v => String(v ?? "").replace(/\D/g, "");
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const nowISO = () => new Date().toISOString();
  const pad = n => String(n).padStart(2, "0");
  const toLocalInput = d => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const toDateInput = d => toLocalInput(d).slice(0, 10);
  const fmtData = v => { if (!v) return ""; const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + "T12:00") : new Date(v); return d.toLocaleDateString("pt-BR"); };
  const fmtDH = v => v ? new Date(v).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  const fmtCPF = v => { const c = so(v); return c.length === 11 ? c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : (v || ""); };
  const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const primeiroNome = n => String(n || "").trim().split(/\s+/)[0] || "";
  const cpfValido = c => {
    c = so(c); if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
    for (let t = 9; t < 11; t++) {
      let s = 0; for (let i = 0; i < t; i++) s += +c[i] * (t + 1 - i);
      if (((s * 10) % 11) % 10 !== +c[t]) return false;
    }
    return true;
  };
  const fmtTel = v => { let t = so(v); if (t.length >= 12 && t.startsWith("55")) t = t.slice(2); return t.length === 11 ? t.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3") : t.length === 10 ? t.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3") : (v || ""); };
  const waLink = tel => { let t = so(tel); if (!t) return ""; if (t.length <= 11) t = "55" + t; return "https://wa.me/" + t; };

  function prazoBadge(t) {
    if (!t.prazo) return "";
    const diff = new Date(t.prazo) - Date.now();
    const abs = Math.abs(diff);
    const txt = abs < D ? Math.max(1, Math.round(abs / H)) + "h" : Math.round(abs / D) + "d";
    if (diff < 0) return `<span class="badge atraso">atrasado há ${txt}</span>`;
    if (diff < D) return `<span class="badge alerta">vence em ${txt}</span>`;
    return `<span class="badge">faltam ${txt}</span>`;
  }
  const atrasada = t => t.prazo && new Date(t.prazo) < Date.now();


  /* ================= camada de dados ================= */
  let DB;

  function supaDB() {
    const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
    const ck = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
    return {
      async sessao() { const { data } = await sb.auth.getSession(); return data.session ? data.session.user.email : null; },
      async entrar(email, senha) { const { data, error } = await sb.auth.signInWithPassword({ email, password: senha }); if (error) throw new Error("E-mail ou senha incorretos."); return data.user.email; },
      async sair() { await sb.auth.signOut(); },
      async todos(tab) {
        const out = []; const step = 1000;
        for (let i = 0; ; i += step) {
          const rows = ck(await sb.from(tab).select("*").range(i, i + step - 1));
          out.push(...rows); if (rows.length < step) break;
        }
        return out;
      },
      async inserir(tab, rows) { return ck(await sb.from(tab).insert(rows).select()); },
      async alterar(tab, id, patch) { return ck(await sb.from(tab).update(patch).eq("id", id).select())[0]; },
      async excluir(tab, id) { ck(await sb.from(tab).delete().eq("id", id)); },
      async upsertPacientes(rows, progresso) {
        for (let i = 0; i < rows.length; i += 500) {
          ck(await sb.from("pacientes").upsert(rows.slice(i, i + 500), { onConflict: "id" }));
          if (progresso) progresso(Math.min(rows.length, i + 500), rows.length);
        }
      }
    };
  }

  function demoDB() {
    const KEY = "livia_acomp_demo_v1";
    let mem;
    const load = () => { if (mem) return mem; try { mem = JSON.parse(localStorage.getItem(KEY)); } catch (e) { } if (!mem) mem = seed(); return mem; };
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { } };
    const user = "demo@consultorio";
    return {
      async sessao() { try { return sessionStorage.getItem("demo_on") ? user : null; } catch (e) { return null; } },
      async entrar() { try { sessionStorage.setItem("demo_on", "1"); } catch (e) { } return user; },
      async sair() { try { sessionStorage.removeItem("demo_on"); } catch (e) { } },
      async todos(tab) { return structuredClone(load()[tab]); },
      async inserir(tab, rows) {
        const db = load(); const ins = rows.map(r => ({ id: uid(), criado_em: nowISO(), criado_por: user, ...r }));
        db[tab].push(...ins); save(); return structuredClone(ins);
      },
      async alterar(tab, id, patch) {
        const db = load(); const r = db[tab].find(x => x.id === id); Object.assign(r, patch);
        if (tab === "tarefas") Object.assign(r, { atualizado_em: nowISO(), atualizado_por: user });
        save(); return structuredClone(r);
      },
      async excluir(tab, id) {
        const db = load(); db[tab] = db[tab].filter(x => x.id !== id);
        if (tab === "pacientes") for (const t of ["pacotes", "laminas", "tarefas"]) db[t] = db[t].filter(x => x.paciente_id !== id);
        if (tab === "pacotes") [...db.laminas, ...db.tarefas].forEach(l => { if (l.pacote_id === id) l.pacote_id = null; });
        save();
      },
      async upsertPacientes(rows) {
        const db = load(); const byId = new Map(db.pacientes.map(p => [p.id, p]));
        for (const r of rows) {
          const ex = byId.get(r.id);
          if (ex) Object.assign(ex, r); else db.pacientes.push({ criado_em: nowISO(), criado_por: user, ...r });
        }
        save();
      }
    };
  }

  /* Banco compartilhado da página do Claude (capability "db").
     Pacientes ficam agrupadas em 16 documentos (cabe o cadastro todo do DS);
     pacotes, lâminas e tarefas são um documento cada. */
  function artDB(db, userNs) {
    const cache = { pacientes: new Map(), pacotes: new Map(), laminas: new Map(), tarefas: new Map() };
    const buckets = new Map(), NB = 16;
    let euId = null; if (userNs) userNs.id().then(v => euId = v).catch(() => { });
    const bucketOf = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0; return "b" + String(Math.abs(h) % NB).padStart(2, "0"); };
    const fila = new Map();
    const serial = (path, fn) => { const p = (fila.get(path) || Promise.resolve()).catch(() => { }).then(fn); fila.set(path, p); return p; };
    const erro = e => new Error(e && e.code === "quota_exceeded" ? "O armazenamento da página está cheio. Exclua lançamentos antigos." :
      e && e.code === "invalid_argument" ? "Sem permissão para alterar. Peça acesso de Colaborador a quem compartilhou." : (e && e.message) || "Não foi possível salvar.");
    const semId = r => { const o = { ...r }; delete o.id; return o; };
    const tentar = async fn => { try { return await fn(); } catch (e) { if (e && e.code === "unavailable") { await new Promise(r => setTimeout(r, 400 + Math.random() * 600)); try { return await fn(); } catch (e2) { throw erro(e2); } } throw erro(e); } };
    const gravarBucket = (b, parcial) => serial("pacientes/" + b, () => tentar(() => {
      const ref = db.doc("pacientes/" + b);
      // update faz merge por paciente: duas pessoas editando pacientes diferentes não se atropelam
      return buckets.has(b) && buckets.get(b).__existe ? ref.update({ rows: parcial }) : ref.set({ rows: buckets.get(b) || parcial });
    }));
    const putPacLocal = row => { const b = bucketOf(row.id); const m = buckets.get(b) || {}; m[row.id] = row; if (!buckets.has(b)) buckets.set(b, m); cache.pacientes.set(row.id, row); return b; };
    const gravarDoc = (tab, row) => serial(tab + "/" + row.id, () => tentar(() => db.collection(tab).doc(row.id).set(semId(row))));
    const apagarDoc = (tab, id) => serial(tab + "/" + id, () => tentar(() => db.collection(tab).doc(id).delete()));
    return {
      assinar(onChange, onError) {
        const vistos = new Set();
        const aviso = meta => onChange(vistos.size === TABELAS.length, meta);
        db.collection("pacientes").onSnapshot(snap => {
          buckets.clear(); cache.pacientes.clear();
          snap.docs.forEach(d => { const rows = { ...((d.data() || {}).rows || {}) }; Object.defineProperty(rows, "__existe", { value: true }); buckets.set(d.id, rows); Object.values(rows).forEach(r => r && r.id && cache.pacientes.set(r.id, r)); });
          vistos.add("pacientes"); aviso(snap.metadata);
        }, onError);
        ["pacotes", "laminas", "tarefas"].forEach(t => db.collection(t).onSnapshot(snap => {
          cache[t].clear(); snap.docs.forEach(d => cache[t].set(d.id, { ...d.data(), id: d.id }));
          vistos.add(t); aviso(snap.metadata);
        }, onError));
      },
      async todos(tab) { return [...cache[tab].values()].map(r => ({ ...r })); },
      async inserir(tab, rows) {
        const out = rows.map(r => ({ ...r, id: uid(), criado_em: nowISO(), criado_por: euId }));
        await Promise.all(out.map(r => tab === "pacientes" ? (b => gravarBucket(b, { [r.id]: r }))(putPacLocal(r)) : (cache[tab].set(r.id, r), gravarDoc(tab, r))));
        return out;
      },
      async alterar(tab, id, patch) {
        const cur = cache[tab].get(id) || { id };
        const next = { ...cur, ...patch };
        if (tab === "tarefas") Object.assign(next, { atualizado_em: nowISO(), atualizado_por: euId });
        if (tab === "pacientes") { const b = putPacLocal(next); await gravarBucket(b, { [id]: next }); }
        else { cache[tab].set(id, next); await gravarDoc(tab, next); }
        return next;
      },
      async excluir(tab, id) {
        if (tab === "pacientes") {
          for (const t of ["pacotes", "laminas", "tarefas"]) for (const r of [...cache[t].values()]) if (r.paciente_id === id) { cache[t].delete(r.id); await apagarDoc(t, r.id); }
          const b = bucketOf(id), m = buckets.get(b) || {}; delete m[id]; cache.pacientes.delete(id);
          await serial("pacientes/" + b, () => tentar(() => db.doc("pacientes/" + b).set({ rows: { ...m } })));
          return;
        }
        if (tab === "pacotes") { for (const l of [...cache.laminas.values()]) if (l.pacote_id === id) await this.alterar("laminas", l.id, { pacote_id: null }); for (const t of [...cache.tarefas.values()]) if (t.pacote_id === id) await this.alterar("tarefas", t.id, { pacote_id: null }); }
        cache[tab].delete(id); await apagarDoc(tab, id);
      },
      async upsertPacientes(rows, progresso) {
        const porB = new Map();
        for (const r of rows) { const b = putPacLocal(r); porB.set(b, { ...(porB.get(b) || {}), [r.id]: r }); }
        let i = 0;
        for (const [b, parcial] of porB) { await gravarBucket(b, parcial); i++; if (progresso) progresso(Math.round(rows.length * i / porB.size), rows.length); }
      }
    };
  }

  function seed() {
    const ago = ms => new Date(Date.now() - ms).toISOString(), em = ms => new Date(Date.now() + ms).toISOString();
    const P = (nome, cpf, tel) => ({ id: uid(), nome, cpf, telefone: tel, email: "", obs: "", criado_em: nowISO(), criado_por: "exemplo" });
    const p = [
      P("Ana Beatriz Souza (exemplo)", "52998224725", "21987654321"),
      P("Carla Mendes Oliveira (exemplo)", "11144477735", "21991234567"),
      P("Juliana Ferreira Lima (exemplo)", "39053344705", "11988887777"),
      P("Patrícia Rocha Alves (exemplo)", "86288366757", "21977776666"),
      P("Renata Gomes Prado (exemplo)", "", "21966665555"),
      P("Bruna Teixeira Melo (exemplo)", "", "21955554444")
    ];
    const pk = [
      { id: uid(), paciente_id: p[1].id, data_compra: toDateInput(ago(40 * D)), qtd_laminas: 3, descricao: "Pacote 1", obs: "" },
      { id: uid(), paciente_id: p[1].id, data_compra: toDateInput(ago(40 * D)), qtd_laminas: 3, descricao: "Pacote 2", obs: "" }
    ];
    const T = (o) => ({ id: uid(), status: "aberta", resposta: "", data_consulta: null, concluida_em: null, criado_em: nowISO(), criado_por: "exemplo", ...o });
    const tf = [
      T({ paciente_id: p[0].id, tipo: "feedback", descricao: "", data_ref: ago(80 * H), prazo: ago(8 * H) }),
      T({ paciente_id: p[3].id, tipo: "feedback", descricao: "Retorno com exames", data_ref: ago(60 * H), prazo: em(12 * H) }),
      T({ paciente_id: p[5].id, tipo: "feedback", descricao: "", data_ref: ago(10 * H), prazo: em(62 * H) }),
      T({ paciente_id: p[2].id, tipo: "duvida", status: "aguardando_dra", descricao: "Posso tomar o manipulado junto com o anticoncepcional?", data_ref: ago(30 * H), prazo: em(18 * H) }),
      T({ paciente_id: p[0].id, tipo: "duvida", status: "respondida", descricao: "Qual o melhor horário para a coleta?", resposta: "Pela manhã, em jejum.", data_ref: ago(50 * H), prazo: ago(2 * H) }),
      T({ paciente_id: p[4].id, tipo: "acompanhamento", pagamento: "pago", pago_em: ago(6 * D), lamina_em: null, data_ref: ago(6 * D), prazo: null, descricao: "" }),
      T({ paciente_id: p[1].id, tipo: "acompanhamento", pagamento: "pago", pago_em: ago(12 * D), lamina_em: toDateInput(ago(3 * H)), pacote_id: pk[0].id, data_ref: ago(12 * D), prazo: em(7 * D), descricao: "" }),
      T({ paciente_id: p[2].id, tipo: "acompanhamento", pagamento: "pendente_complemento", pago_em: null, lamina_em: toDateInput(ago(2 * D)), data_ref: ago(2 * D), prazo: null, descricao: "Pagou a lâmina em março" }),
      T({ paciente_id: p[3].id, tipo: "acompanhamento", status: "agendada", pagamento: "pago", pago_em: ago(20 * D), lamina_em: toDateInput(ago(9 * D)), data_consulta: em(3 * D), data_ref: ago(20 * D), prazo: null, descricao: "" })
    ];
    return { pacientes: p, pacotes: pk, laminas: [], tarefas: tf };
  }

  /* ================= estado ================= */
  const S = { pacientes: [], pacotes: [], laminas: [], tarefas: [], tab: "hoje", busca: "", verConcluidas: false, imp: null };
  const pac = id => S.pacientes.find(p => p.id === id) || { nome: "(paciente removida)" };
  const abertas = tipo => S.tarefas.filter(t => t.tipo === tipo && t.status !== "concluida");
  const porPrazo = (a, b) => new Date(a.prazo || 8.64e15) - new Date(b.prazo || 8.64e15);
  // lâminas usadas do pacote: usos avulsos (laminas) + consultas em que a lâmina chegou pelo pacote
  const enviadas = pacoteId => S.laminas.filter(l => l.pacote_id === pacoteId).length + S.tarefas.filter(t => t.pacote_id === pacoteId).length;
  const saldoPacote = pk => pk.qtd_laminas - enviadas(pk.id);
  const pacotesDe = pid => S.pacotes.filter(k => k.paciente_id === pid).sort((a, b) => (a.data_compra || "").localeCompare(b.data_compra || ""));
  const saldoPaciente = pid => pacotesDe(pid).reduce((s, k) => s + Math.max(0, saldoPacote(k)), 0);

  async function carregar() {
    const res = await Promise.all(TABELAS.map(t => DB.todos(t)));
    TABELAS.forEach((t, i) => S[t] = res[i]);
    S.pacientes.sort((a, b) => norm(a.nome).localeCompare(norm(b.nome)));
  }
  async function acao(fn, ok) {
    try { await fn(); await carregar(); render(); if (ok) toast(ok); }
    catch (e) { console.error(e); toast("⚠️ " + e.message); }
  }


  // Chave de reconhecimento: CPF quando houver; sem CPF, nome + celular.
  const fimTel = t => so(t).slice(-8);
  function analisarImport() {
    const I = S.imp, m = I.map;
    const get = (row, k) => { const v = m[k] >= 0 ? String(row[m[k]] ?? "").trim() : ""; return /^[-–.\s]*$/.test(v) ? "" : v; };
    const porCpf = new Map(S.pacientes.filter(p => p.cpf).map(p => [p.cpf, p]));
    const porNome = new Map();
    S.pacientes.filter(p => !p.cpf).forEach(p => { const k = norm(p.nome); porNome.set(k, [...(porNome.get(k) || []), p]); });
    const acharExistente = x => {
      if (x.cpf && porCpf.has(x.cpf)) return porCpf.get(x.cpf);
      const cands = porNome.get(norm(x.nome)) || [];
      return cands.find(p => !x.telefone || !p.telefone || fimTel(p.telefone) === fimTel(x.telefone));
    };
    const vistos = new Map(); const cpfInv = []; let dup = 0, semCpf = 0;
    for (const row of I.rows) {
      const nome = get(row, "nome").replace(/\s+/g, " "); if (!nome) continue;
      let cpf = so(get(row, "cpf"));
      if (cpf.length >= 8 && cpf.length < 11) cpf = cpf.padStart(11, "0"); // Excel come zeros à esquerda
      if (cpf.length !== 11) cpf = "";
      const x = { nome, cpf: cpf || null, telefone: so(get(row, "telefone")) || so(get(row, "telefone2")), email: get(row, "email").toLowerCase() };
      const k = cpf || "n:" + norm(nome) + "|" + fimTel(x.telefone);
      if (vistos.has(k)) { const y = vistos.get(k); y.telefone ||= x.telefone; y.email ||= x.email; dup++; continue; }
      if (!cpf) semCpf++; else if (!cpfValido(cpf)) cpfInv.push(x);
      vistos.set(k, x);
    }
    const novas = [], atualizar = [];
    for (const x of vistos.values()) { const ex = acharExistente(x); if (ex) { x.ex = ex; atualizar.push(x); } else novas.push(x); }
    const all = [...vistos.values()];
    const preview = all.slice(0, 15).map(x => ({ ...x, sit: (x.ex ? `<span class="badge marca">atualizar</span>` : `<span class="badge ok">nova</span>`) + (x.cpf ? (cpfValido(x.cpf) ? "" : ` <span class="badge alerta">CPF?</span>`) : ` <span class="badge">sem CPF</span>`) }));
    return { novas, atualizar, semCpf, cpfInv, dup, preview, total: all.length };
  }

  async function lerArquivo(file) {
    const buf = await file.arrayBuffer();
    let rows;
    if (/\.xlsx?$/i.test(file.name)) {
      if (!window.XLSX) await carregarScript("vendor/xlsx-0.18.5.full.min.js").catch(() => carregarScript("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"));
      const wb = XLSX.read(buf, { type: "array" });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: "" });
    } else {
      let txt;
      try { txt = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (e) { txt = new TextDecoder("windows-1252").decode(buf); }
      rows = parseCSV(txt.replace(/^﻿/, ""));
    }
    rows = rows.filter(r => r.some(c => String(c).trim()));
    // cabeçalho: primeira linha que tenha "nome" (o DS às vezes põe título antes)
    let hi = rows.findIndex(r => r.some(c => /nome/i.test(c)));
    if (hi < 0) hi = 0;
    const headers = rows[hi].map(c => String(c).trim());
    // procura primeiro o nome exato da coluna, depois parecido (ignorando "Recebe mensagens de WhatsApp?" etc.)
    const find = (exato, re, not = /recebe|mae|pai|social|respons|conv|plano|medic|prof|indica/) => {
      const i = headers.findIndex(h => exato.test(norm(h))); if (i >= 0) return i;
      return headers.findIndex(h => re.test(norm(h)) && !not.test(norm(h)));
    };
    const tel = find(/^(celular|whatsapp)$/, /celular|whats/), fixo = find(/^telefone$/, /fone|tel/);
    S.imp = {
      arquivo: file.name, headers, rows: rows.slice(hi + 1),
      map: { nome: find(/^nome completo$/, /nome|paciente/), cpf: find(/^cpf$/, /cpf/), telefone: tel >= 0 ? tel : fixo, telefone2: tel >= 0 ? fixo : -1, email: find(/^e-?mail$/, /e-?mail/) }
    };
  }

  function parseCSV(txt) {
    const first = txt.split(/\r?\n/)[0];
    const delim = [";", ",", "\t"].map(d => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const out = []; let row = [], cell = "", q = false;
    for (let i = 0; i < txt.length; i++) {
      const c = txt[i];
      if (q) { if (c === '"') { if (txt[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === delim) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && txt[i + 1] === "\n") i++; row.push(cell); out.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); out.push(row); }
    return out;
  }
  const carregarScript = src => new Promise((ok, err) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => err(new Error("Não carregou o leitor de Excel. Salve como CSV e tente de novo.")); document.head.appendChild(s); });

  async function confirmarImport() {
    const r = analisarImport();
    const rows = [...r.novas, ...r.atualizar].map(x => {
      const ex = x.ex || {};
      return { id: ex.id || uid(), cpf: x.cpf || ex.cpf || null, nome: x.nome, telefone: x.telefone || ex.telefone || null, email: x.email || ex.email || null };
    });
    const btn = $("[data-action=impConfirmar]");
    await acao(async () => {
      await DB.upsertPacientes(rows, (f, t) => { if (btn) btn.textContent = `Importando ${f} de ${t}...`; });
      S.imp = null; S.tab = "pacientes";
    }, `✓ ${r.novas.length} nova(s) e ${r.atualizar.length} atualizada(s)`);
  }


  /* ================= salvar ================= */
  const pacoteLivre = pid => pacotesDe(pid).find(k => saldoPacote(k) > 0);
  async function salvar(tipo, fd, formEl) {
    const v = Object.fromEntries(fd.entries());
    if ("paciente_id" in v && !v.paciente_id) { toast("Escolha a paciente na lista."); return; }
    const pid = v.paciente_id;
    const voltar = formEl.dataset.voltar;
    const fim = () => { fecharModal(); if (voltar) modalFicha(voltar); };
    const ins = (tab, rows, msg) => acao(async () => { await DB.inserir(tab, rows); fim(); }, msg);
    const agora = new Date();
    switch (tipo) {
      case "feedback": {
        // por padrão o pedido é "agora"; se a paciente pediu antes, a data pode ser ajustada (nunca no futuro)
        let ref = v.data_ref ? new Date(v.data_ref) : agora;
        if (isNaN(ref) || ref > agora) ref = agora;
        const lim = ref.getTime() + CFG.prazoFeedbackHoras * H;
        return ins("tarefas", [{ paciente_id: pid, tipo, status: "aberta", descricao: v.descricao || "", data_ref: ref.toISOString(), prazo: new Date(lim).toISOString() }], `✓ Retorno cadastrado · a Dra. tem até ${fmtDH(lim)}`);
      }
      case "duvida":
        return ins("tarefas", [{ paciente_id: pid, tipo, status: "aguardando_dra", descricao: v.descricao, data_ref: agora.toISOString(), prazo: new Date(agora.getTime() + CFG.prazoDuvidaHoras * H).toISOString() }], "✓ Dúvida enviada para a Dra.");
      case "pagou": {
        if (abertas("acompanhamento").some(t => t.paciente_id === pid && etapa(t) === "aguardando")) { toast("Essa paciente já está aguardando a lâmina."); return; }
        if (!v.forma) { toast("Toque em Pix ou Cartão."); return; }
        const d = new Date(v.pago_em + "T12:00").toISOString();
        return ins("tarefas", [{ paciente_id: pid, tipo: "acompanhamento", status: "aberta", pagamento: "pago", forma_pagamento: v.forma, pago_em: d, lamina_em: null, data_ref: d, prazo: null, descricao: v.descricao || "" }], `✓ Consulta paga no ${FORMA[v.forma]} · aguardando a lâmina`);
      }
      case "chegou": {
        const lam = v.lamina_em || toDateInput(agora);
        const prazoAg = new Date(new Date(lam + "T12:00").getTime() + CFG.prazoAgendarDias * D).toISOString();
        const tId = v.vincular || "";
        const t0 = tId && S.tarefas.find(t => t.id === tId);
        const pacPid = t0 ? t0.paciente_id : pid;
        const k = v.usar_pacote ? pacoteLivre(pacPid) : null;
        const nome = primeiroNome(pac(pacPid).nome);
        if (t0) return acao(async () => { await DB.alterar("tarefas", tId, { lamina_em: lam, prazo: prazoAg, pacote_id: k ? k.id : (t0.pacote_id || null) }); fim(); }, `✓ Lâmina de ${nome} registrada · a equipe já pode agendar`);
        const pg = v.pagamento || "pago";
        return ins("tarefas", [{ paciente_id: pid, tipo: "acompanhamento", status: "aberta", pagamento: pg, forma_pagamento: pg === "pago" ? (v.forma || null) : null, pago_em: pg === "pago" ? agora.toISOString() : null, lamina_em: lam, pacote_id: k ? k.id : null, data_ref: new Date(lam + "T12:00").toISOString(), prazo: pg === "pago" ? prazoAg : null, descricao: v.descricao || "" }],
          pg === "pago" ? `✓ Lâmina de ${nome} registrada · a equipe já pode agendar` : `✓ Lâmina de ${nome} registrada · pagamento pendente`);
      }
      case "pacote": {
        if (!v.forma) { toast("Toque em Pix ou Cartão."); return; }
        const n = Math.max(1, +v.n || 1), ja = pacotesDe(pid).length;
        const rows = Array.from({ length: n }, (_, i) => ({ paciente_id: pid, data_compra: v.data_compra, qtd_laminas: CFG.laminasPorPacote, forma_pagamento: v.forma, descricao: "Pacote " + (ja + i + 1), obs: v.obs || null }));
        return ins("pacotes", rows, `✓ ${n} pacote${n > 1 ? "s" : ""} · ${n * CFG.laminasPorPacote} lâminas`);
      }
      case "paciente": {
        const cpf = so(v.cpf) || null;
        if (cpf && cpf.length !== 11) { toast("CPF precisa ter 11 números."); return; }
        if (cpf && S.pacientes.some(p => p.cpf === cpf && p.id !== v.id)) { toast("Já existe paciente com esse CPF."); return; }
        const row = { nome: v.nome.trim(), cpf, telefone: so(v.telefone) || null, email: v.email || null, obs: v.obs || null };
        return acao(async () => { if (v.id) await DB.alterar("pacientes", v.id, row); else await DB.inserir("pacientes", [row]); fecharModal(); if (v.id) modalFicha(v.id); }, cpf && !cpfValido(cpf) ? "Salvo, mas confira o CPF (dígito inválido)" : "✓ Paciente salva");
      }
      case "responder":
        return acao(async () => { await DB.alterar("tarefas", v.id, { resposta: v.resposta, status: "respondida" }); fim(); }, "✓ Resposta salva · a equipe vai repassar");
      case "agendar":
        return acao(async () => { await DB.alterar("tarefas", v.id, { data_consulta: new Date(v.data_consulta).toISOString(), status: "agendada" }); fim(); }, "✓ Consulta agendada");
    }
  }

  /* ================= interface ================= */
  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
    feedback: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    lamina: '<rect x="2.5" y="8" width="19" height="8" rx="1.5"/><circle cx="13" cy="12" r="2"/><path d="M6.5 8v8"/>',
    duvida: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><path d="M12 17.5h.01"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6 6 0 0 1 3.5 5.8"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.8Z"/><path d="M9.2 8.8c.2 3 3 5.8 6 6l1-1.6-1.9-1-1 .9c-1-.4-1.9-1.3-2.3-2.3l.9-1-1-1.9Z"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v5h16v-5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5Z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
    send: '<path d="M21 3 10 14"/><path d="M21 3l-7 18-4-7-7-4Z"/>',
    seta: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    spark: '<path d="M12 3c.4 4.4 2.6 6.6 7 7-4.4.4-6.6 2.6-7 7-.4-4.4-2.6-6.6-7-7 4.4-.4 6.6-2.6 7-7Z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    reabrir: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    pag: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>',
    sino: '<path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
    hourglass: '<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/>'
  };
  const ic = (n, c = "") => `<svg class="ic ${c}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;
  const PAGINAS = {
    inicio: { t: "Início", i: "home" }, feedback: { t: "Feedback 72h", i: "feedback", curto: "Feedback" },
    consultas: { t: "Consultas pagas", i: "cal", curto: "Consultas" }, pacotes: { t: "Pacotes", i: "lamina" },
    duvidas: { t: "Dúvidas", i: "duvida" }, pacientes: { t: "Pacientes", i: "users" }, importar: { t: "Importar do DS", i: "upload" }
  };
  const CORES = ["#643660", "#8C4479", "#9A6B8F", "#5B4A8B", "#3F6E73", "#A0524F", "#6E5A3A", "#4E6A8C"];
  const iniciais = n => { const p = String(n || "?").trim().split(/\s+/).filter(w => /^\p{L}/u.test(w)); if (!p.length) p.push("?"); return ((p[0] || "")[0] || "?").toUpperCase() + (p.length > 1 ? (p[p.length - 1][0] || "").toUpperCase() : ""); };
  const corDe = n => { let h = 0; for (const c of String(n)) h = (h * 33 + c.charCodeAt(0)) | 0; return CORES[Math.abs(h) % CORES.length]; };
  const av = (nome, cls = "") => `<span class="av ${cls}" style="background:${corDe(nome)}">${esc(iniciais(nome))}</span>`;
  const relTempo = ms => { const a = Math.abs(ms); return a < H ? Math.max(1, Math.round(a / 60e3)) + " min" : a < D ? Math.round(a / H) + "h" : Math.round(a / D) + (Math.round(a / D) === 1 ? " dia" : " dias"); };
  const estado = t => { if (!t.prazo) return "ok"; const d = new Date(t.prazo) - Date.now(); return d < 0 ? "late" : d < D ? "soon" : "ok"; };
  const chipPrazo = t => {
    if (!t.prazo) return "";
    const d = new Date(t.prazo) - Date.now(), e = estado(t);
    return e === "late" ? `<span class="chip late"><span class="pt"></span>atrasado há ${relTempo(d)}</span>` : e === "soon" ? `<span class="chip soon">${ic("clock", "sm")}vence em ${relTempo(d)}</span>` : `<span class="chip">faltam ${relTempo(d)}</span>`;
  };
  const diaHora = v => { const d = new Date(v); return d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }).replace(".", "") + " · " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); };
  const waTexto = (tel, txt) => { const l = waLink(tel); return l ? l + (txt ? "?text=" + encodeURIComponent(txt) : "") : ""; };
  const MSG = Object.assign({
    feedback: "Olá, {nome}! Tudo bem? Aqui é da equipe da Dra. Lívia. Segue o retorno da Dra. sobre o seu acompanhamento:",
    consulta: "Olá, {nome}! Aqui é da equipe da Dra. Lívia. Sua lâmina chegou! 💜 Vamos agendar sua consulta? Qual dia e horário ficam melhores para você?",
    resposta: "Olá, {nome}! A Dra. Lívia respondeu sua dúvida:\n\n{resposta}",
    pendente_lamina: "Olá, {nome}! Aqui é da equipe da Dra. Lívia. Recebemos sua lâmina 💜 Para seguirmos com a análise, falta o pagamento da lâmina. Posso te enviar os dados?",
    pendente_consulta: "Olá, {nome}! Aqui é da equipe da Dra. Lívia. Recebemos sua lâmina 💜 Para agendarmos sua consulta, falta o pagamento da consulta. Posso te enviar os dados?",
    pendente_complemento: "Olá, {nome}! Aqui é da equipe da Dra. Lívia. Recebemos sua lâmina 💜 Como o prazo da consulta anterior venceu, falta o complemento para uma nova consulta. Posso te enviar os dados?"
  }, CFG.mensagens || {});
  const FORMA = { pix: "Pix", cartao: "Cartão" };
  const formaChip = f => f && FORMA[f] ? `<span class="chip">${ic("pag", "sm")}${FORMA[f]}</span>` : "";
  // Botões grandes de Pix / Cartão (um toque)
  const pillsForma = (sel = "") => `<div class="pills">${Object.entries(FORMA).map(([v, l]) => `<label class="pill"><input type="radio" name="forma" value="${v}" ${sel === v ? "checked" : ""}/><span>${v === "pix" ? "◆" : "▭"} ${l}</span></label>`).join("")}</div>`;
  const PAG = { pago: "Pago", pendente_lamina: "Falta pagar a lâmina", pendente_consulta: "Falta pagar nova consulta", pendente_complemento: "Falta complementar (prazo vencido)" };
  const msg = (k, p, extra = {}) => MSG[k].replace("{nome}", primeiroNome(p.nome)).replace("{resposta}", extra.resposta || "");

  function anel(t) {
    const r = 19, c = 2 * Math.PI * r;
    const total = Math.max(1, new Date(t.prazo) - new Date(t.data_ref)), rest = new Date(t.prazo) - Date.now();
    const f = Math.min(1, Math.max(0, rest / total)), e = estado(t);
    const txt = rest < 0 ? "!" : rest < D ? Math.max(1, Math.round(rest / H)) + "h" : Math.round(rest / D) + "d";
    return `<div class="anel ${e}" title="Prazo de ${CFG.prazoFeedbackHoras}h"><svg viewBox="0 0 46 46"><circle class="trilho" cx="23" cy="23" r="${r}"/>
      <circle class="arco" cx="23" cy="23" r="${r}" style="--c:${c.toFixed(1)};stroke-dasharray:${c.toFixed(1)};stroke-dashoffset:${(c * (1 - (e === "late" ? 1 : f))).toFixed(1)}"/></svg><b>${txt}</b></div>`;
  }

  /* ---------- estado da interface ---------- */
  Object.assign(S, { tab: "inicio", f: { feedback: "pend", duvidas: "dra", consultas: "abertas" }, aberto: null, rascunho: {}, recentes: [], eu: "", entrar: true, pendRender: false });
  const usarRecente = pid => { S.recentes = [pid, ...S.recentes.filter(x => x !== pid)].slice(0, 5); };

  const fb = () => abertas("feedback");
  const dvDra = () => abertas("duvida").filter(t => t.status === "aguardando_dra");
  const dvRep = () => abertas("duvida").filter(t => t.status === "respondida");
  // Consulta paga: aguardando lâmina → (pagamento pendente) → agendar → agendada → feita
  const laminaEm = t => t.lamina_em || (t.pagamento == null ? String(t.data_ref || "").slice(0, 10) : null); // registros antigos
  const pendente = t => !!t.pagamento && t.pagamento !== "pago";
  const etapa = t => t.status === "concluida" ? "feita" : t.status === "agendada" ? "agendada" : pendente(t) ? "pagar" : !laminaEm(t) ? "aguardando" : "agendar";
  const naEtapa = e => abertas("acompanhamento").filter(t => etapa(t) === e);
  const acAg = () => naEtapa("agendar"), acMarc = () => naEtapa("agendada"), acPagar = () => naEtapa("pagar"), acEspera = () => naEtapa("aguardando");
  const recente = t => laminaEm(t) && Date.now() - new Date(laminaEm(t) + "T23:59") < D;
  const comSaldo = () => S.pacientes.filter(p => saldoPaciente(p.id) > 0);
  try { S.visao = localStorage.getItem("livia_visao") || ""; } catch (e) { S.visao = ""; }

  function contagens() {
    const f = fb(), a = acAg();
    return {
      feedback: { n: f.length, late: f.filter(atrasada).length },
      consultas: { n: a.length + acPagar().length, late: a.filter(atrasada).length },
      duvidas: { n: dvDra().length + dvRep().length, late: [...dvDra(), ...dvRep()].filter(atrasada).length }
    };
  }

  function renderNav() {
    const c = contagens();
    const item = k => { const n = c[k]; return n ? `<span class="cnt ${n.late ? "late" : ""}">${n.late || n.n}</span>` : ""; };
    $("#sidenav").innerHTML = Object.entries(PAGINAS).filter(([k]) => k !== "importar").map(([k, p]) =>
      `<button class="nav-i ${S.tab === k || (k === "pacientes" && S.tab === "importar") ? "on" : ""}" data-action="nav" data-tab="${k}">${ic(p.i)}${p.t}${c[k] ? item(k) : ""}</button>`).join("");
    $("#bottomnav").innerHTML = ["inicio", "feedback", "consultas", "pacotes", "duvidas"].map(k => {
      const p = PAGINAS[k], n = c[k];
      return `<button class="${S.tab === k ? "on" : ""}" data-action="nav" data-tab="${k}">${ic(p.i)}<span>${p.curto || p.t}</span>${n && n.n ? `<span class="dot ${n.late ? "" : "calm"}">${n.late || n.n}</span>` : ""}</button>`;
    }).join("");
    $("#titulo").textContent = PAGINAS[S.tab].t;
  }

  // Não redesenha enquanto alguém digita (os dados chegam ao vivo de outras pessoas)
  const digitando = () => { const a = document.activeElement; return a && a.closest && a.closest("#view") && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.id !== "busca"; };
  function render(force) {
    if (!force && digitando()) { S.pendRender = true; return; }
    S.pendRender = false;
    renderNav();
    const v = $("#view"), y = window.scrollY;
    const f = { inicio: vInicio, feedback: vFeedback, consultas: vConsultas, pacotes: vPacotes, duvidas: vDuvidas, pacientes: vPacientes, importar: vImportar }[S.tab];
    v.innerHTML = (MODO === "demo" ? `<div class="demo">Modo demonstração · dados de exemplo salvos só neste navegador.</div>` : "") + f();
    v.classList.toggle("entrar", S.entrar);
    if (S.entrar) { contarAnimado(v); window.scrollTo(0, 0); } else window.scrollTo(0, y);
    S.entrar = false;
    if (S.tab === "pacientes") { const i = $("#busca"); if (i && S.focoBusca) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
    const ta = S.aberto && $(`#view [data-inline="${S.aberto.id}"] input, #view [data-inline="${S.aberto.id}"] textarea`);
    if (ta && S.aberto.foco) { ta.focus(); S.aberto.foco = false; }
  }
  function contarAnimado(root) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    root.querySelectorAll("[data-count]").forEach(el => {
      const alvo = +el.dataset.count; if (!alvo) return; const t0 = performance.now(), dur = 700;
      const passo = t => { const k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(alvo * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(passo); };
      el.textContent = "0"; requestAnimationFrame(passo);
    });
  }
  function ir(tab) { S.tab = tab; S.entrar = true; S.aberto = null; fecharModal(); render(true); }

  const vazio = (titulo, sub, iconName = "check") => `<div class="vazio"><div class="bolha">${ic(iconName, "lg")}</div><b>${titulo}</b>${sub || ""}</div>`;
  const ph = (titulo, sub, acts = "") => `<div class="ph"><div><h2>${titulo}</h2>${sub ? `<p>${sub}</p>` : ""}</div><span class="sp"></span><div class="acts">${acts}</div></div>`;
  const seg = (k, ops) => `<div class="seg" role="tablist">${ops.map(([v, l, n]) => `<button class="${S.f[k] === v ? "on" : ""}" data-action="filtro" data-k="${k}" data-v="${v}">${l}${n != null ? `<span class="k">${n}</span>` : ""}</button>`).join("")}</div>`;

  /* ---------- cartão de tarefa ---------- */
  function cartao(t, opt = {}) {
    const p = pac(t.paciente_id), e = t.status === "concluida" || t.status === "agendada" ? "ok" : estado(t);
    let lead, meta, acts = "", inline = "";
    const wa = (txt) => p.telefone ? `<a class="btn wa icon" href="${waTexto(p.telefone, txt)}" target="_blank" rel="noopener" title="Abrir WhatsApp">${ic("wa")}</a>` : "";
    const aberto = S.aberto && S.aberto.id === t.id;
    if (t.tipo === "feedback") {
      lead = t.status === "concluida" ? `<div class="leadic">${ic("check")}</div>` : anel(t);
      meta = `<span>${ic("feedback", "sm")} pediu retorno ${fmtDH(t.data_ref)}</span>`;
      acts = t.status === "concluida" ? `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>`
        : wa(msg("feedback", p)) + `<button class="btn done" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Retorno feito</button>`;
    } else if (t.tipo === "acompanhamento") {
      const et = etapa(t), lam = laminaEm(t);
      const fechar = `<button class="btn ghost" type="button" data-action="fecharInline">Cancelar</button>`;
      lead = `<div class="leadic ${e === "late" && et === "agendar" ? "late" : ""}">${ic({ aguardando: "hourglass", pagar: "pag", agendar: "cal", agendada: "cal", feita: "check" }[et])}</div>`;
      const pagoHa = t.pago_em ? Math.floor((Date.now() - new Date(t.pago_em)) / D) : null;
      if (et === "aguardando") {
        meta = `<span>consulta paga ${pagoHa == null ? "" : pagoHa <= 0 ? "hoje" : `há ${pagoHa} dia${pagoHa > 1 ? "s" : ""}`}</span><span class="chip">aguardando lâmina</span>${formaChip(t.forma_pagamento)}`;
        acts = aberto ? "" : `<button class="btn pri" data-action="inline" data-id="${t.id}">${ic("lamina", "sm")}Lâmina chegou</button>`;
        if (aberto) { const k = pacoteLivre(t.paciente_id);
          inline = `<form class="inline" data-form="chegou" data-inline="${t.id}"><input type="hidden" name="vincular" value="${t.id}"/>
          <label>A lâmina chegou em<input type="date" name="lamina_em" value="${toDateInput(new Date())}" required/></label>
          ${k ? `<label class="check" style="flex-basis:100%"><input type="checkbox" name="usar_pacote" checked/> Usar 1 lâmina do pacote (saldo ${saldoPaciente(t.paciente_id)})</label>` : ""}
          <button class="btn pri" type="submit">${ic("check", "sm")}Confirmar</button>${fechar}</form>`; }
      } else if (et === "pagar") {
        meta = `<span>lâmina chegou ${fmtData(lam)}</span><span class="chip soon">${ic("pag", "sm")}${PAG[t.pagamento]}</span>`;
        acts = aberto ? "" : wa(msg(t.pagamento, p)) + `<button class="btn done" data-action="inline" data-id="${t.id}">${ic("check", "sm")}Pagou</button>`;
        if (aberto) inline = `<div class="inline pagar" data-inline="${t.id}"><span class="rot">Como pagou?</span>
          <button class="btn lg forma" data-action="pago" data-id="${t.id}" data-forma="pix">◆ Pix</button><button class="btn lg forma" data-action="pago" data-id="${t.id}" data-forma="cartao">▭ Cartão</button>${fechar}</div>`;
      } else if (et === "agendar") {
        meta = `<span>lâmina chegou ${fmtData(lam)}</span>${recente(t) ? `<span class="chip marca">${ic("sino", "sm")}novo</span>` : ""}`;
        acts = aberto ? "" : wa(msg("consulta", p)) + `<button class="btn pri" data-action="inline" data-id="${t.id}">${ic("cal", "sm")}Agendar</button>`;
      } else if (et === "agendada") {
        meta = `<span class="chip ok">${ic("cal", "sm")}${diaHora(t.data_consulta)}</span>`;
        acts = aberto ? "" : `<button class="btn sm" data-action="inline" data-id="${t.id}">Remarcar</button><button class="btn done sm" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Consulta feita</button>`;
      } else {
        meta = `<span>consulta realizada ${fmtData(t.concluida_em)}</span>`;
        acts = `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>`;
      }
      if (aberto && (et === "agendar" || et === "agendada")) inline = `<form class="inline" data-form="agendar" data-inline="${t.id}"><input type="hidden" name="id" value="${t.id}"/>
        <label>Dia e hora da consulta<input type="datetime-local" name="data_consulta" required value="${t.data_consulta ? toLocalInput(t.data_consulta) : ""}"/></label>
        <button class="btn pri" type="submit">${ic("check", "sm")}Confirmar</button>${fechar}</form>`;
    } else {
      lead = `<div class="leadic ${e === "late" ? "late" : ""}">${ic("duvida")}</div>`;
      meta = `<span>${t.status === "respondida" ? "dúvida respondida pela Dra." : "paciente com dúvida"}</span>`;
      acts = t.status === "aguardando_dra" ? `<button class="btn pri" data-action="nav" data-tab="duvidas">Responder</button>`
        : t.status === "respondida" ? `<button class="btn done" data-action="nav" data-tab="duvidas">Repassar</button>` : "";
    }
    const prazo = t.status === "concluida" || t.status === "agendada" || (t.tipo === "acompanhamento" && etapa(t) !== "agendar") ? "" : chipPrazo(t);
    return `<article class="card ${e === "late" && t.status !== "concluida" ? "late" : ""}" data-card="${t.id}">
      <div class="lead">${lead}</div>
      <div class="body"><button class="nome" data-action="ficha" data-id="${t.paciente_id}">${esc(p.nome)}</button><div class="meta">${meta}${prazo}</div></div>
      <div class="acts">${acts}</div>
      ${t.descricao && !opt.semDesc ? `<div class="desc">${esc(t.descricao)}</div>` : ""}${inline}</article>`;
  }
  const lista = (arr, vz) => arr.length ? `<div class="stack stag">${arr.map(t => cartao(t)).join("")}</div>` : vz;

  /* ---------- Início ---------- */
  const ehDra = () => S.visao ? S.visao === "dra" : /l[ií]via/i.test(S.eu || "");
  const faces = arr => `<span class="faces">${arr.slice(0, 3).map(t => av(pac(t.paciente_id).nome)).join("")}</span>`;
  const tile = (k, icon, n, label, sub, rostos, alerta) => `<button class="tile ${alerta ? "alerta" : ""}" data-action="nav" data-tab="${k}">
      <span class="top"><span class="bolota">${ic(icon)}</span><span class="seta">${ic("seta", "sm")}</span></span>
      <span class="n num" data-count="${n}">${n}</span><span class="l">${label}</span><span class="s">${rostos || ""}${sub}</span></button>`;
  const plural = (n, um, varios) => n === 1 ? um : varios;
  function vInicio() {
    const dra = ehDra(), hr = new Date().getHours();
    const data = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
    const visao = `<div class="seg visao">${[["equipe", "Equipe"], ["dra", "Dra. Lívia"]].map(([v, l]) => `<button class="${(dra ? "dra" : "equipe") === v ? "on" : ""}" data-action="visao" data-v="${v}">${l}</button>`).join("")}</div>`;
    const ola = `${hr < 12 ? "Bom dia" : hr < 18 ? "Boa tarde" : "Boa noite"}${S.eu ? `, <em>${esc(primeiroNome(S.eu))}</em>` : ""}`;
    const f = fb().sort(porPrazo), fLate = f.filter(atrasada).length;
    if (dra) {
      const resp = [...f, ...dvDra()].sort(porPrazo), late = resp.filter(atrasada).length;
      const frase = late ? `<span class="chip late"><span class="pt"></span>${late} ${plural(late, "retorno atrasado", "retornos atrasados")}</span>` : resp.length ? `<span class="chip soon">${resp.length} para responder</span> Os mais urgentes estão primeiro.` : `<span class="chip ok">${ic("check", "sm")}tudo respondido</span> Nenhum retorno ou dúvida esperando você.`;
      return `<section class="hero"><div class="hero-top"><p class="eyebrow">${data}</p>${visao}</div><h2>${ola}</h2><p class="resumo">${frase}</p>
        <div class="hero-acts"><button class="btn pri lg" data-action="novo" data-tipo="chegou">${ic("lamina", "sm")}Registrar lâmina que chegou</button></div></section>
        <div class="tiles">
          ${tile("feedback", "feedback", f.length, "Retornos 72h", fLate ? `<span class="chip late">${fLate} ${plural(fLate, "atrasado", "atrasados")}</span>` : "para dar retorno", faces(f), fLate)}
          ${tile("duvidas", "duvida", dvDra().length, "Dúvidas para responder", dvDra().filter(atrasada).length ? `<span class="chip late">${dvDra().filter(atrasada).length} atrasada(s)</span>` : "das pacientes", faces(dvDra()), dvDra().filter(atrasada).length)}
          ${tile("consultas", "hourglass", acEspera().length, "Aguardando lâmina", "consultas já pagas", faces(acEspera()), false)}
          ${tile("consultas", "cal", acMarc().length, "Consultas agendadas", "pendentes de passar", faces(acMarc()), false)}
        </div>
        <section class="sec"><div class="sec-h"><h3>Para você responder</h3><span class="c">${resp.length}</span><span class="sp"></span><span class="muted small">mais urgentes primeiro</span></div>
          ${lista(resp, vazio("Tudo respondido ✨", `<span class="small">Nenhum retorno ou dúvida esperando.</span>`))}</section>
        <section class="sec"><div class="sec-h"><h3>Aguardando lâmina</h3><span class="c">${acEspera().length}</span><span class="sp"></span><span class="muted small">quando a lâmina chegar, toque em "Lâmina chegou"</span></div>
          ${lista(acEspera().sort((a, b) => new Date(a.pago_em || a.data_ref) - new Date(b.pago_em || b.data_ref)), vazio("Nenhuma paciente aguardando lâmina", "", "hourglass"))}</section>`;
    }
    const ag = acAg().sort(porPrazo), novos = ag.filter(recente), pagar = acPagar();
    const fila = [...f, ...dvRep(), ...ag].filter(t => atrasada(t) || (t.prazo && new Date(t.prazo) - Date.now() < D)).sort(porPrazo);
    const late = fila.filter(atrasada).length;
    const frase = late ? `<span class="chip late"><span class="pt"></span>${late} ${plural(late, "atrasada", "atrasadas")}</span> Comece por elas, estão logo abaixo.`
      : fila.length ? `<span class="chip soon">${fila.length} ${plural(fila.length, "vence", "vencem")} hoje</span> Nada atrasado até agora.`
      : `<span class="chip ok">${ic("check", "sm")}tudo em dia</span> Nenhuma pendência urgente. Bom trabalho!`;
    const nomes = arr => { const n = arr.map(t => esc(primeiroNome(pac(t.paciente_id).nome))); return n.length <= 3 ? n.join(", ").replace(/, ([^,]*)$/, " e $1") : n.slice(0, 3).join(", ") + ` e mais ${n.length - 3}`; };
    const proximas = acMarc().sort((a, b) => new Date(a.data_consulta) - new Date(b.data_consulta)).slice(0, 5);
    return `<section class="hero"><div class="hero-top"><p class="eyebrow">${data}</p>${visao}</div><h2>${ola}</h2><p class="resumo">${frase}</p></section>
      ${novos.length ? `<button class="aviso" data-action="nav" data-tab="consultas"><span class="sino">${ic("sino")}</span><span><b>A Dra. registrou ${novos.length} ${plural(novos.length, "lâmina que chegou", "lâminas que chegaram")}</b><span>Agende a consulta de ${nomes(novos)}</span></span>${ic("seta")}</button>` : ""}
      <div class="tiles">
        ${tile("consultas", "cal", ag.length, "Consultas para agendar", ag.filter(atrasada).length ? `<span class="chip late">${ag.filter(atrasada).length} fora do prazo</span>` : "lâmina já chegou", faces(ag), ag.filter(atrasada).length)}
        ${tile("consultas", "pag", pagar.length, "Pagamentos pendentes", pagar.length ? "lâmina chegou sem pagamento" : "nenhum", faces(pagar), false)}
        ${tile("feedback", "feedback", f.length, "Retornos 72h", fLate ? `<span class="chip late">${fLate} ${plural(fLate, "atrasado", "atrasados")}</span>` : "com a Dra.", faces(f), fLate)}
        ${tile("duvidas", "duvida", dvRep().length, "Dúvidas para repassar", `${dvDra().length} com a Dra.`, faces(dvRep()), dvRep().filter(atrasada).length)}
      </div>
      <section class="sec"><div class="sec-h"><h3>Fila de hoje</h3><span class="c">${fila.length}</span><span class="sp"></span><span class="muted small">atrasados primeiro</span></div>
        ${lista(fila, vazio("Tudo em dia ✨", `<span class="small">Nada atrasado e nada vencendo nas próximas 24h.</span>`))}</section>
      ${pagar.length ? `<section class="sec"><div class="sec-h"><h3>Pagamentos pendentes</h3><span class="c">${pagar.length}</span></div>${lista(pagar)}</section>` : ""}
      ${proximas.length ? `<section class="sec"><div class="sec-h"><h3>Próximas consultas</h3><span class="c">${acMarc().length}</span><span class="sp"></span><button class="btn sm ghost" data-action="nav" data-tab="consultas">Ver todas ${ic("seta", "sm")}</button></div>${lista(proximas)}</section>` : ""}`;
  }

  /* ---------- Feedback ---------- */
  function vFeedback() {
    const f = fb().sort(porPrazo), concl = S.tarefas.filter(t => t.tipo === "feedback" && t.status === "concluida").sort((a, b) => new Date(b.concluida_em) - new Date(a.concluida_em)).slice(0, 40);
    let corpo;
    if (S.f.feedback === "done") corpo = lista(concl, vazio("Nenhum feedback concluído ainda", "", "feedback"));
    else {
      const g = (t, arr) => arr.length ? `<section class="sec" style="margin-top:22px"><div class="sec-h"><h3>${t}</h3><span class="c">${arr.length}</span></div>${lista(arr)}</section>` : "";
      corpo = f.length ? g("Atrasados", f.filter(t => estado(t) === "late")) + g("Vencem em 24h", f.filter(t => estado(t) === "soon")) + g("No prazo", f.filter(t => estado(t) === "ok"))
        : vazio("Nenhum retorno pendente", `<span class="small">Quando uma paciente pedir feedback, cadastre pelo botão +.</span>`);
    }
    return ph("Feedback 72h", `Pacientes em retorno que escolheram receber feedback. A Dra. tem ${CFG.prazoFeedbackHoras}h a partir do cadastro. O anel mostra o tempo que resta.`,
      `<button class="btn pri" data-action="novo" data-tipo="feedback">${ic("plus", "sm")}Pediu retorno</button>`) +
      seg("feedback", [["pend", "Pendentes", f.length], ["done", "Concluídos", null]]) + corpo;
  }

  /* ---------- Consultas pagas ---------- */
  function vConsultas() {
    const esp = acEspera().sort((a, b) => new Date(a.pago_em || a.data_ref) - new Date(b.pago_em || b.data_ref)), pg = acPagar(), a = acAg().sort(porPrazo), g = acMarc().sort((x, y) => new Date(x.data_consulta) - new Date(y.data_consulta));
    const feitas = S.tarefas.filter(t => t.tipo === "acompanhamento" && t.status === "concluida").sort((x, y) => new Date(y.concluida_em) - new Date(x.concluida_em)).slice(0, 40);
    const col = (titulo, step, arr, vz, cls = "") => `<div class="col ${cls}"><div class="col-h"><span class="step">${step}</span>${titulo}<span class="c">${arr.length}</span></div>${arr.length ? `<div class="stack stag">${arr.map(t => cartao(t)).join("")}</div>` : `<div class="vazio">${vz}</div>`}</div>`;
    return ph("Consultas pagas", `Pacientes que já pagaram a consulta. A Dra. agenda com o resultado da lâmina: quando ela registra que a lâmina chegou, a paciente vai para "Agendar".`,
      `<button class="btn" data-action="novo" data-tipo="chegou">${ic("lamina", "sm")}Lâmina chegou</button><button class="btn pri" data-action="novo" data-tipo="pagou">${ic("plus", "sm")}Pagou a consulta</button>`) +
      seg("consultas", [["abertas", "Em andamento", esp.length + pg.length + a.length + g.length], ["feitas", "Realizadas", null]]) +
      (S.f.consultas === "feitas" ? lista(feitas, vazio("Nenhuma consulta realizada ainda", "", "cal"))
        : `<div class="board four">${col("Aguardando lâmina", 1, esp, "Ninguém aguardando.")}${col("Pagamento pendente", "!", pg, "Nenhum pagamento pendente.", "col-pag")}${col("Agendar", 2, a, "Nada para agendar.")}${col("Agendadas", 3, g, "Nenhuma consulta marcada.")}</div>`);
  }

  /* ---------- Pacotes (sempre 3 lâminas) ---------- */
  function cartaoPacote(p) {
    const ks = pacotesDe(p.id), tot = ks.reduce((s, k) => s + k.qtd_laminas, 0), sl = saldoPaciente(p.id);
    const dots = ks.flatMap(k => Array.from({ length: k.qtd_laminas }, (_, i) => i < enviadas(k.id)));
    return `<article class="card"><div class="body"><button class="nome" data-action="ficha" data-id="${p.id}">${esc(p.nome)}</button>
      <div class="meta"><span>${ks.length} ${plural(ks.length, "pacote", "pacotes")} · ${tot - sl} de ${tot} lâminas usadas</span>${sl ? `<span class="chip marca">${sl} ${plural(sl, "disponível", "disponíveis")}</span>` : `<span class="chip">pacotes usados</span>`}</div>
      <div class="dots" title="Cheio = lâmina usada">${dots.map(x => `<i class="${x ? "" : "livre"}"></i>`).join("")}</div></div>
      <div class="acts">${sl ? `<button class="btn sm" data-action="usarLamina" data-id="${p.id}">Usar 1 lâmina</button>` : ""}<button class="btn sm ghost" data-action="novo" data-tipo="pacote" data-pid="${p.id}">${ic("plus", "sm")}Pacote</button></div></article>`;
  }
  function vPacotes() {
    const ids = [...new Set(S.pacotes.map(k => k.paciente_id))].map(id => S.pacientes.find(p => p.id === id)).filter(Boolean);
    const com = ids.filter(p => saldoPaciente(p.id) > 0).sort((a, b) => norm(a.nome).localeCompare(norm(b.nome))), sem = ids.filter(p => !saldoPaciente(p.id));
    const disp = com.reduce((s, p) => s + saldoPaciente(p.id), 0);
    return ph("Pacotes de lâminas", `Cada pacote tem ${CFG.laminasPorPacote} lâminas. Quando a Dra. registra que a lâmina chegou, ela desconta do pacote automaticamente.`, `<button class="btn pri" data-action="novo" data-tipo="pacote">${ic("plus", "sm")}Comprou pacote</button>`) +
      `<div class="stats"><span class="chip marca">${S.pacotes.length} ${plural(S.pacotes.length, "pacote vendido", "pacotes vendidos")}</span><span class="chip ok">${disp} ${plural(disp, "lâmina disponível", "lâminas disponíveis")}</span><span class="chip">${com.length} ${plural(com.length, "paciente com saldo", "pacientes com saldo")}</span></div>` +
      (ids.length ? `<section class="sec" style="margin-top:14px"><div class="sec-h"><h3>Com lâminas disponíveis</h3><span class="c">${com.length}</span></div>${com.length ? `<div class="stack stag">${com.map(cartaoPacote).join("")}</div>` : vazio("Nenhum pacote com saldo", "", "box")}</section>
        ${sem.length ? `<section class="sec"><div class="sec-h"><h3>Pacotes já usados</h3><span class="c">${sem.length}</span></div><div class="stack">${sem.map(cartaoPacote).join("")}</div></section>` : ""}`
        : vazio("Nenhum pacote vendido ainda", `<p class="small">Quando uma paciente comprar, toque em "Comprou pacote".</p>`, "box"));
  }

  /* ---------- Dúvidas ---------- */
  function cartaoDuvida(t) {
    const p = pac(t.paciente_id), r = S.rascunho[t.id] || "";
    let base = `<article class="card conversa ${t.status === "aguardando_dra" && estado(t) === "late" ? "late" : ""}" data-card="${t.id}">
      <div class="topo">${av(p.nome)}<div><button class="nome" data-action="ficha" data-id="${t.paciente_id}">${esc(p.nome)}</button><div class="meta"><span>perguntou ${fmtDH(t.data_ref)}</span>${t.status === "aguardando_dra" ? chipPrazo(t) : ""}</div></div></div>
      <div class="bolha pac">${esc(t.descricao)}</div>`;
    if (t.status === "aguardando_dra") base += `<form class="responder" data-form="responder" data-inline="${t.id}"><input type="hidden" name="id" value="${t.id}"/>
      <textarea name="resposta" data-rascunho="${t.id}" placeholder="Resposta da Dra. Lívia..." required>${esc(r)}</textarea><button class="btn pri" type="submit" title="Salvar resposta">${ic("send", "sm")}Responder</button></form>`;
    else {
      base += `<div class="bolha dra"><small>Dra. Lívia</small>${esc(t.resposta)}</div>`;
      base += `<div class="acts">${t.status === "respondida" ? (p.telefone ? `<a class="btn wa" href="${waTexto(p.telefone, msg("resposta", p, { resposta: t.resposta }))}" target="_blank" rel="noopener">${ic("wa", "sm")}Enviar no WhatsApp</a>` : "") +
        `<button class="btn done" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Repassado à paciente</button>` : `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>`}</div>`;
    }
    return base + `</article>`;
  }
  function vDuvidas() {
    const a = dvDra().sort(porPrazo), r = dvRep().sort(porPrazo);
    const c = S.tarefas.filter(t => t.tipo === "duvida" && t.status === "concluida").sort((x, y) => new Date(y.concluida_em) - new Date(x.concluida_em)).slice(0, 30);
    const arr = { dra: a, rep: r, ok: c }[S.f.duvidas];
    const vz = { dra: vazio("Nenhuma dúvida esperando a Dra.", "", "duvida"), rep: vazio("Nada para repassar", ""), ok: vazio("Nenhuma dúvida concluída ainda", "", "duvida") }[S.f.duvidas];
    return ph("Dúvidas", "A equipe registra a dúvida, a Dra. Lívia responde aqui mesmo e a equipe envia a resposta pelo WhatsApp.", `<button class="btn pri" data-action="novo" data-tipo="duvida">${ic("plus", "sm")}Nova dúvida</button>`) +
      seg("duvidas", [["dra", "Aguardando a Dra.", a.length], ["rep", "Para repassar", r.length], ["ok", "Concluídas", null]]) +
      (arr.length ? `<div class="stack stag">${arr.map(cartaoDuvida).join("")}</div>` : vz);
  }

  /* ---------- Pacientes ---------- */
  function filtrarPacientes(q, lim = 100) {
    const n = norm(q), d = so(q);
    if (!n) return S.pacientes.slice(0, lim);
    return S.pacientes.filter(p => norm(p.nome).includes(n) || (d.length >= 3 && so(p.cpf).includes(d)) || (d.length >= 4 && so(p.telefone).includes(d))).slice(0, lim);
  }
  const linhaPac = p => {
    const pend = S.tarefas.filter(t => t.paciente_id === p.id && t.status !== "concluida" && t.status !== "agendada").length, sl = saldoPaciente(p.id);
    return `<button class="prow" data-action="ficha" data-id="${p.id}">${av(p.nome)}<span style="min-width:0"><span class="nm" style="display:block">${esc(p.nome)}</span><span class="sub">${p.cpf ? "CPF " + fmtCPF(p.cpf) : "sem CPF"}${p.telefone ? " · " + fmtTel(p.telefone) : ""}</span></span>
      <span class="tags">${pend ? `<span class="chip soon">${pend} pendente${pend > 1 ? "s" : ""}</span>` : ""}${sl ? `<span class="chip marca">${sl} lâmina${sl > 1 ? "s" : ""}</span>` : ""}</span></button>`;
  };
  function vPacientes() {
    const arr = filtrarPacientes(S.busca);
    return ph("Pacientes", `${S.pacientes.length.toLocaleString("pt-BR")} no cadastro. Busque por nome, CPF ou telefone.`,
      `<button class="btn" data-action="nav" data-tab="importar">${ic("upload", "sm")}Importar do DS</button><button class="btn pri" data-action="novo" data-tipo="paciente">${ic("plus", "sm")}Nova paciente</button>`) +
      `<div class="busca">${ic("search")}<input type="search" id="busca" placeholder="Buscar paciente..." value="${esc(S.busca)}" autocomplete="off"/></div>` +
      (S.pacientes.length ? (arr.length ? `<div class="plist stag">${arr.map(linhaPac).join("")}</div>${arr.length === 100 ? `<p class="muted small">Mostrando as primeiras 100. Digite para refinar.</p>` : ""}` : vazio("Ninguém encontrado", `<span class="small">Confira a grafia ou busque pelo CPF.</span>`, "search"))
        : vazio("Nenhuma paciente ainda", `<p class="small">Importe a planilha do sistema DS para começar.</p><button class="btn pri" data-action="nav" data-tab="importar">${ic("upload", "sm")}Importar do DS</button>`, "users"));
  }

  /* ---------- Importar ---------- */
  function vImportar() {
    const I = S.imp;
    let h = ph("Importar do DS", "Exporte a lista de pacientes no sistema DS e envie o arquivo aqui. Entram nome, CPF, celular e e-mail. Quem já existe é atualizada, sem duplicar.") +
      `<label class="drop" id="dropzone"><input type="file" id="arquivo" accept=".csv,.txt,.xlsx,.xls" hidden/><div class="bolota">${ic("upload", "lg")}</div><b>Arraste o arquivo aqui ou toque para escolher</b><span class="muted small">.xls, .xlsx ou .csv</span></label>`;
    if (!I) return h;
    const opt = sel => `<option value="-1">(não importar)</option>` + I.headers.map((c, i) => `<option value="${i}" ${sel === i ? "selected" : ""}>${esc(c || "coluna " + (i + 1))}</option>`).join("");
    const r = analisarImport();
    h += `<section class="sec"><div class="sec-h"><h3>1 · Confira as colunas</h3><span class="c">${esc(I.arquivo)} · ${I.rows.length} linhas</span></div>
      <div class="map"><label>Nome completo<select data-map="nome">${opt(I.map.nome)}</select></label><label>CPF<select data-map="cpf">${opt(I.map.cpf)}</select></label>
      <label>Celular / WhatsApp<select data-map="telefone">${opt(I.map.telefone)}</select></label><label>Telefone (reserva)<select data-map="telefone2">${opt(I.map.telefone2)}</select></label>
      <label>E-mail<select data-map="email">${opt(I.map.email)}</select></label></div></section>
      <section class="sec"><div class="sec-h"><h3>2 · Resultado</h3></div>
      <div class="stats"><span class="chip ok">${r.novas.length} nova${r.novas.length === 1 ? "" : "s"}</span><span class="chip marca">${r.atualizar.length} já cadastrada${r.atualizar.length === 1 ? "" : "s"}</span>
        ${r.semCpf ? `<span class="chip">${r.semCpf} sem CPF (reconhecidas por nome + celular)</span>` : ""}${r.cpfInv.length ? `<span class="chip soon">${r.cpfInv.length} CPF com dígito inválido</span>` : ""}${r.dup ? `<span class="chip">${r.dup} repetidas juntadas</span>` : ""}</div>
      <div class="plist">${r.preview.map(x => `<div class="prow" style="cursor:default">${av(x.nome)}<span style="min-width:0"><span class="nm" style="display:block">${esc(x.nome)}</span><span class="sub">${x.cpf ? "CPF " + fmtCPF(x.cpf) : "sem CPF"}${x.telefone ? " · " + fmtTel(x.telefone) : ""}</span></span><span class="tags">${x.sit}</span></div>`).join("")}</div>
      ${r.total > r.preview.length ? `<p class="muted small">Prévia das primeiras ${r.preview.length} de ${r.total}.</p>` : ""}
      <div class="form-acts"><button class="btn ghost" data-action="impCancelar">Cancelar</button><button class="btn pri" data-action="impConfirmar" ${r.novas.length + r.atualizar.length ? "" : "disabled"}>${ic("upload", "sm")}Importar ${(r.novas.length + r.atualizar.length).toLocaleString("pt-BR")} pacientes</button></div></section>`;
    return h;
  }

  /* ---------- Folhas (modais) ---------- */
  function abrirModal(html, wide) {
    const drawer = wide === true;
    $("#camada").innerHTML = `<div class="overlay" data-action="fechar"></div><div class="sheet anim ${drawer ? "drawer" : ""}" role="dialog" aria-modal="true" id="modalCard">
      <button class="btn ghost icon x" data-action="fechar" aria-label="Fechar">${ic("x")}</button>${html}</div>`;
    $(".fab").classList.toggle("open", true);
    const f = $("#modalCard").querySelector("input:not([type=hidden]):not([type=checkbox]):not([readonly]),textarea");
    if (f && !drawer && matchMedia("(min-width: 641px)").matches) f.focus();
  }
  function fecharModal() {
    $("#camada").innerHTML = ""; const fab = $(".fab"); if (fab) fab.classList.remove("open");
    if (S.pendRender) render();
  }
  const modalAberto = () => !!$("#modalCard");

  const picker = pid => {
    const p = pid ? pac(pid) : null;
    const rec = S.recentes.filter(id => id !== pid).map(id => S.pacientes.find(x => x.id === id)).filter(Boolean);
    return `<div class="picker"><label>Paciente</label>
      ${p ? `<div class="escolhida">${av(p.nome)}<b>${esc(p.nome)}</b><button type="button" class="btn ghost sm" data-action="trocarPac">Trocar</button></div>` :
        `<input type="text" class="pick-q" placeholder="Digite o nome ou CPF" autocomplete="off"/>`}
      <input type="hidden" name="paciente_id" value="${pid || ""}"/><div class="opts hidden"></div>
      ${!p && rec.length ? `<div class="recentes">${rec.map(r => `<button type="button" data-action="pickRecente" data-id="${r.id}">${esc(r.nome.split(" ").slice(0, 2).join(" "))}</button>`).join("")}</div>` : ""}</div>`;
  };
  const form = (titulo, tipo, corpo) => `<h2>${titulo}</h2><form class="form" data-form="${tipo}">${corpo}
    <div class="form-acts"><button type="button" class="btn ghost" data-action="fechar">Cancelar</button><button class="btn pri" type="submit">${ic("check", "sm")}Salvar</button></div></form>`;

  function modalNovo(tipo, pid) {
    const hoje = toDateInput(new Date());
    if (tipo === "menu") {
      const op = (t, icon, titulo, sub) => `<button data-action="novo" data-tipo="${t}"><span class="leadic">${ic(icon)}</span><b>${titulo}</b><span>${sub}</span></button>`;
      return abrirModal(`<h2>O que aconteceu?</h2><div class="menu-novo">
        ${op("feedback", "feedback", "Pediu retorno", "Feedback · a Dra. tem 72h")}${op("duvida", "duvida", "Paciente com dúvida", "A Dra. responde no app")}
        ${op("pagou", "pag", "Pagou a consulta", "Fica aguardando a lâmina")}${op("chegou", "lamina", "Lâmina chegou", "Vai para agendar")}
        ${op("pacote", "box", "Comprou pacote", `${CFG.laminasPorPacote} lâminas cada`)}${op("paciente", "user", "Nova paciente", "Cadastro rápido")}</div>`);
    }
    const M = {
      feedback: () => form("Pediu retorno (feedback)", "feedback", `${picker(pid)}
        <div class="ctx" data-prazo>${ic("clock", "sm")}<span data-prazo-txt>${textoPrazo(Date.now())}</span>
          <button type="button" class="btn sm ghost ajustar" data-action="ajustarData">${ic("plus", "sm")}Ajustar data</button></div>
        <div class="ajuste hidden" data-ajuste>
          <label>Quando a paciente pediu o retorno<input type="datetime-local" name="data_ref" value="${toLocalInput(new Date())}" max="${toLocalInput(new Date())}"/></label>
          <div class="quickset"><button type="button" class="btn sm" data-action="quando" data-h="0">Agora</button><button type="button" class="btn sm" data-action="quando" data-h="-3">3h atrás</button><button type="button" class="btn sm" data-action="quando" data-h="-24">Ontem</button><button type="button" class="btn sm" data-action="quando" data-h="-48">2 dias atrás</button></div>
        </div>
        <label>Observação (opcional)<input name="descricao" placeholder="Ex.: retorno com exames"/></label>`),
      duvida: () => form("Paciente com dúvida", "duvida", `${picker(pid)}
        <label>A dúvida da paciente<textarea name="descricao" required placeholder="Escreva como a paciente perguntou"></textarea></label>`),
      pagou: () => form("Pagou a consulta", "pagou", `${picker(pid)}
        <div class="campo"><span class="rot">Como pagou</span>${pillsForma()}</div>
        <label>Data do pagamento<input type="date" name="pago_em" value="${hoje}" required/></label>
        <div class="ctx">${ic("hourglass", "sm")}<span>Ela fica em <b>Aguardando lâmina</b>. Quando a lâmina chegar, a Dra. registra e a equipe agenda.</span></div>
        <label>Observação (opcional)<input name="descricao" placeholder="Ex.: Pix, cartão, valor"/></label>`),
      chegou: () => form("Lâmina chegou", "chegou", `${picker(pid)}
        <label>A lâmina chegou em<input type="date" name="lamina_em" value="${hoje}" required/></label>
        <div data-ctx="chegou">${ctxChegou(pid)}</div>
        <label>Observação (opcional)<input name="descricao"/></label>`),
      pacote: () => form("Comprou pacote", "pacote", `${picker(pid)}
        <div class="campo"><span class="rot">Quantidade</span><div class="stepper"><button type="button" class="btn icon" data-action="passo" data-d="-1" aria-label="Menos">−</button>
          <div class="qtd"><b data-lam>${CFG.laminasPorPacote} lâminas</b><small data-pac>1 pacote</small></div><input type="hidden" name="n" value="1"/>
          <button type="button" class="btn icon" data-action="passo" data-d="1" aria-label="Mais">${ic("plus", "sm")}</button></div></div>
        <div class="campo"><span class="rot">Como pagou</span>${pillsForma()}</div>
        <label>Data da compra<input type="date" name="data_compra" value="${hoje}" required/></label>
        <label>Observação (opcional)<input name="obs" placeholder="Ex.: NF emitida"/></label>`),
      paciente: () => formPaciente()
    };
    abrirModal(M[tipo]());
  }
  // Texto do prazo do retorno, conforme a hora em que a paciente pediu
  function textoPrazo(ms) {
    const lim = ms + CFG.prazoFeedbackHoras * H, agora = Date.now() - ms < 60e3;
    const pediu = agora ? `O prazo de ${CFG.prazoFeedbackHoras}h começa agora.` : `Pediu em <b>${fmtDH(ms)}</b>.`;
    return `${pediu} A Dra. tem até <b>${fmtDH(lim)}</b> para dar o retorno${lim < Date.now() ? ` <span class="chip late">já vencido</span>` : ""}.`;
  }
  // O que acontece quando a lâmina chega, conforme a situação da paciente
  function ctxChegou(pid) {
    if (!pid) return `<p class="hint">Escolha a paciente para ver a situação dela.</p>`;
    const esp = abertas("acompanhamento").find(t => t.paciente_id === pid && etapa(t) === "aguardando");
    const k = pacoteLivre(pid);
    const pacote = k ? `<label class="check"><input type="checkbox" name="usar_pacote" checked/> Usar 1 lâmina do pacote (saldo ${saldoPaciente(pid)})</label>` : "";
    if (esp) return `<input type="hidden" name="vincular" value="${esp.id}"/><div class="ctx ok">${ic("check", "sm")}<span>Consulta já paga${esp.pago_em ? " em " + fmtData(esp.pago_em) : ""}. Ela vai direto para <b>Agendar</b> e a equipe é avisada.</span></div>${pacote}`;
    const op = (v, t, sub, on) => `<label class="opcao"><input type="radio" name="pagamento" value="${v}" ${on ? "checked" : ""}/><span><b>${t}</b><small>${sub}</small></span></label>`;
    return `<div class="ctx">${ic("pag", "sm")}<span>Essa paciente não tem consulta paga aguardando lâmina. Qual a situação do pagamento?</span></div>
      <div class="opcoes">${op("pago", "Já pagou a consulta", "Vai direto para Agendar", true)}<div class="forma-pago">${pillsForma()}</div>${op("pendente_lamina", "Falta pagar a lâmina", "Só a lâmina")}
      ${op("pendente_consulta", "Falta pagar nova consulta", "Não pagou nem a lâmina nem a consulta")}${op("pendente_complemento", "Falta complementar", "Pagou a lâmina, mas o prazo venceu e precisa de nova consulta")}</div>${pacote}`;
  }
  function opcoesPacote(pid) {
    if (!pid) return `<option value="">Escolha a paciente primeiro</option>`;
    const ks = pacotesDe(pid).filter(k => saldoPacote(k) > 0);
    return ks.map((k, i) => `<option value="${k.id}" ${i === 0 ? "selected" : ""}>${esc(k.descricao || "Pacote")} · compra ${fmtData(k.data_compra)} · saldo ${saldoPacote(k)}</option>`).join("") + `<option value="">Avulsa (sem pacote)</option>`;
  }
  function formPaciente(p = {}) {
    return form(p.id ? "Editar paciente" : "Nova paciente", "paciente", `<input type="hidden" name="id" value="${p.id || ""}"/>
      <label>Nome completo<input name="nome" required value="${esc(p.nome || "")}"/></label>
      <div class="row2"><label>CPF<input name="cpf" inputmode="numeric" value="${fmtCPF(p.cpf)}" placeholder="000.000.000-00"/></label>
      <label>Celular / WhatsApp<input name="telefone" inputmode="tel" value="${esc(fmtTel(p.telefone))}"/></label></div>
      <label>E-mail<input type="email" name="email" value="${esc(p.email || "")}"/></label>
      <label>Observações<textarea name="obs">${esc(p.obs || "")}</textarea></label>`);
  }

  function modalFicha(id) {
    const p = pac(id); usarRecente(id);
    const ks = pacotesDe(id), ls = S.laminas.filter(l => l.paciente_id === id);
    const ts = S.tarefas.filter(t => t.paciente_id === id);
    const comp = ks.reduce((s, k) => s + k.qtd_laminas, 0), usadas = ks.reduce((s, k) => s + enviadas(k.id), 0);
    // Histórico: cada acontecimento vira um evento com data
    const ev = [];
    const add = (quando, icone, titulo, extra = "", cls = "", acts = "") => quando && ev.push({ q: new Date(String(quando).length === 10 ? quando + "T12:00" : quando), icone, titulo, extra, cls, acts });
    const lixo = t => `<button class="btn sm ghost danger" data-action="excluir" data-tab="tarefas" data-id="${t.id}" data-pid="${id}" title="Excluir">${ic("trash", "sm")}</button>`;
    ks.forEach(k => add(k.data_compra, "box", `Comprou ${k.descricao || "pacote"} · ${k.qtd_laminas} lâminas`, [formaChip(k.forma_pagamento), k.obs ? esc(k.obs) : ""].join(" ")));
    ls.forEach(l => add(l.recebida_em || l.enviada_em, "lamina", "Usou 1 lâmina do pacote"));
    ts.forEach(t => {
      const desc = t.descricao ? `<div class="small" style="white-space:pre-wrap">${esc(t.descricao)}</div>` : "";
      if (t.tipo === "feedback") {
        add(t.data_ref, "feedback", "Pediu retorno (feedback)", t.status === "concluida" ? "" : chipPrazo(t) + desc, t.status !== "concluida" && atrasada(t) ? "late" : "", t.status === "concluida" ? "" : `<button class="btn sm done" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Retorno feito</button>` + lixo(t));
        if (t.status === "concluida") add(t.concluida_em, "check", "Retorno feito pela Dra.", "", "feito", `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>` + lixo(t));
      } else if (t.tipo === "duvida") {
        add(t.data_ref, "duvida", "Dúvida", `<div class="bolha pac small">${esc(t.descricao)}</div>${t.resposta ? `<div class="bolha dra small" style="margin-top:6px"><small>Dra. Lívia</small>${esc(t.resposta)}</div>` : ""}`, "", lixo(t));
        if (t.status === "concluida") add(t.concluida_em, "check", "Resposta repassada à paciente", "", "feito");
      } else {
        const et = etapa(t);
        if (t.pago_em) add(t.pago_em, "pag", "Pagou a consulta", formaChip(t.forma_pagamento) + desc, "feito", lixo(t));
        if (laminaEm(t)) add(laminaEm(t), "lamina", "Lâmina chegou", (t.pacote_id ? `<span class="chip marca">do pacote</span>` : "") + (et === "pagar" ? ` <span class="chip soon">${PAG[t.pagamento]}</span>` : ""), et === "pagar" ? "late" : "", t.pago_em ? "" : lixo(t));
        if (et === "aguardando") add(Date.now(), "hourglass", "Aguardando a lâmina chegar", "", "", "");
        if (et === "agendar") add(Date.now(), "cal", "Falta agendar a consulta", chipPrazo(t), atrasada(t) ? "late" : "");
        if (t.data_consulta) add(t.data_consulta, "cal", et === "feita" ? "Consulta realizada" : "Consulta agendada", et === "agendada" ? `<span class="chip ok">${diaHora(t.data_consulta)}</span>` : "", et === "feita" ? "feito" : "",
          et === "agendada" ? `<button class="btn sm done" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Consulta feita</button>` : et === "feita" ? `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>` : "");
      }
    });
    ev.sort((a, b) => b.q - a.q);
    const futuro = e => e.q > Date.now() + 60e3;
    const resumo = [
      [ts.filter(t => t.tipo === "acompanhamento" && t.pago_em).length, "consulta paga", "consultas pagas"], [ts.filter(t => t.tipo === "acompanhamento" && t.status === "concluida").length, "consulta feita", "consultas feitas"],
      [ks.length, "pacote", "pacotes"], [ts.filter(t => t.tipo === "feedback").length, "retorno", "retornos"], [ts.filter(t => t.tipo === "duvida").length, "dúvida", "dúvidas"]
    ].map(([n, um, v]) => [n, n === 1 ? um : v]);
    abrirModal(`<div class="ficha-h">${av(p.nome)}<div style="min-width:0"><h2>${esc(p.nome)}</h2><div class="sub">${p.cpf ? "CPF " + fmtCPF(p.cpf) : "sem CPF"}${p.telefone ? " · " + fmtTel(p.telefone) : ""}${p.email ? " · " + esc(p.email) : ""}</div></div></div>
      ${p.obs ? `<p class="small" style="white-space:pre-wrap">${esc(p.obs)}</p>` : ""}
      <div class="resumo-pac">${resumo.map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join("")}</div>
      <div class="ficha-acts">${p.telefone ? `<a class="btn wa sm" href="${waLink(p.telefone)}" target="_blank" rel="noopener">${ic("wa", "sm")}WhatsApp</a>` : ""}
        <button class="btn sm" data-action="novo" data-tipo="feedback" data-pid="${id}">${ic("feedback", "sm")}Pediu retorno</button>
        <button class="btn sm" data-action="novo" data-tipo="duvida" data-pid="${id}">${ic("duvida", "sm")}Dúvida</button>
        <button class="btn sm" data-action="novo" data-tipo="pagou" data-pid="${id}">${ic("pag", "sm")}Pagou consulta</button>
        <button class="btn sm" data-action="novo" data-tipo="chegou" data-pid="${id}">${ic("lamina", "sm")}Lâmina chegou</button>
        <button class="btn sm" data-action="novo" data-tipo="pacote" data-pid="${id}">${ic("box", "sm")}Pacote</button>
        <button class="btn sm ghost" data-action="editarPac" data-id="${id}">${ic("edit", "sm")}Editar</button></div>
      ${ks.length ? `<section class="sec" style="margin-top:20px"><div class="sec-h"><h3>Lâminas do pacote</h3><span class="c">${comp - usadas} de ${comp} disponíveis</span></div>
        <div class="dots" style="margin:0 0 8px">${ks.flatMap(k => Array.from({ length: k.qtd_laminas }, (_, i) => `<i class="${i < enviadas(k.id) ? "" : "livre"}"></i>`)).join("")}</div>
        <div class="tbl-wrap"><table class="mini-t"><tr><th>Pacote</th><th>Compra</th><th class="num">Saldo</th><th></th></tr>${ks.map(k => `<tr><td>${esc(k.descricao || "Pacote")} ${formaChip(k.forma_pagamento)}</td><td>${fmtData(k.data_compra)}</td><td class="num">${saldoPacote(k)} de ${k.qtd_laminas}</td>
          <td style="text-align:right"><button class="btn sm ghost danger" data-action="excluir" data-tab="pacotes" data-id="${k.id}" data-pid="${id}" title="Excluir pacote">${ic("trash", "sm")}</button></td></tr>`).join("")}</table></div></section>` : ""}
      <section class="sec" style="margin-top:22px"><div class="sec-h"><h3>Histórico</h3><span class="c">${ev.length}</span></div>
        ${ev.length ? `<ul class="tl">${ev.map(e => `<li class="${e.cls}"><div class="t">${ic(e.icone, "sm")} ${e.titulo}</div><div class="m">${futuro(e) ? "marcada para " : ""}${e.icone === "hourglass" || (e.titulo.startsWith("Falta") ) ? "agora" : fmtDH(e.q)}</div>${e.extra ? `<div class="ex">${e.extra}</div>` : ""}${e.acts ? `<div class="acts">${e.acts}</div>` : ""}</li>`).join("")}</ul>` : `<p class="muted small">Nada lançado ainda.</p>`}</section>
      <div class="form-acts" style="margin-top:24px"><button class="btn sm ghost danger" data-action="excluir" data-tab="pacientes" data-id="${id}">${ic("trash", "sm")}Excluir paciente</button></div>`, true);
    $("#modalCard").dataset.ficha = id;
  }

  /* ---------- Busca rápida (Ctrl+K) ---------- */
  function abrirPaleta() {
    $("#camada").innerHTML = `<div class="overlay" data-action="fechar"></div><div class="palette" id="palette" role="dialog" aria-modal="true">
      <div class="in">${ic("search")}<input id="palQ" placeholder="Buscar paciente por nome, CPF ou telefone" autocomplete="off"/></div><div class="res" id="palRes"></div>
      <div class="rod">↑ ↓ para navegar · Enter abre a ficha · Esc fecha</div></div>`;
    S.palSel = 0; pintarPaleta(""); $("#palQ").focus();
  }
  function pintarPaleta(q) {
    const arr = q.trim() ? filtrarPacientes(q, 8) : S.recentes.map(id => S.pacientes.find(p => p.id === id)).filter(Boolean);
    S.palArr = arr; S.palSel = Math.min(S.palSel, Math.max(0, arr.length - 1));
    $("#palRes").innerHTML = arr.length ? (q.trim() ? "" : `<div class="muted small" style="padding:6px 10px">Recentes</div>`) + arr.map((p, i) => `<div class="it ${i === S.palSel ? "sel" : ""}" data-action="ficha" data-id="${p.id}">${av(p.nome)}<div><div>${esc(p.nome)}</div><div class="sub">${p.cpf ? "CPF " + fmtCPF(p.cpf) : "sem CPF"}${p.telefone ? " · " + fmtTel(p.telefone) : ""}</div></div></div>`).join("")
      : `<div class="muted small" style="padding:14px 10px">${q.trim() ? "Ninguém encontrado." : "Digite para buscar entre " + S.pacientes.length.toLocaleString("pt-BR") + " pacientes."}</div>`;
  }

  /* ---------- Toast com desfazer ---------- */
  let toastT;
  function toast(texto, desfazer) {
    const el = $("#toast"); el.innerHTML = ""; const s = document.createElement("span"); s.textContent = texto; el.appendChild(s);
    el.classList.toggle("temacao", !!desfazer);
    if (desfazer) { const b = document.createElement("button"); b.textContent = "Desfazer"; b.onclick = () => { el.classList.remove("show"); desfazer(); }; el.appendChild(b); }
    el.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), desfazer ? 6000 : 2800);
  }

  function concluir(id, btn) {
    const t = S.tarefas.find(x => x.id === id); if (!t) return;
    const antes = { status: t.status, concluida_em: t.concluida_em || null };
    const card = btn && btn.closest(".card");
    const go = async () => {
      try { await DB.alterar("tarefas", id, { status: "concluida", concluida_em: nowISO() }); await carregar(); render(true); if (modalAberto() && $("#modalCard").dataset.ficha) modalFicha($("#modalCard").dataset.ficha); }
      catch (e) { toast("⚠️ " + e.message); return; }
      const nome = primeiroNome(pac(t.paciente_id).nome);
      toast({ feedback: `Retorno de ${nome} feito ✓`, duvida: `Resposta repassada a ${nome} ✓`, acompanhamento: `Consulta de ${nome} realizada ✓` }[t.tipo],
        () => acao(() => DB.alterar("tarefas", id, antes), "Desfeito"));
    };
    if (card && !matchMedia("(prefers-reduced-motion: reduce)").matches) { card.style.maxHeight = card.offsetHeight + "px"; requestAnimationFrame(() => card.classList.add("concluindo")); setTimeout(go, 650); }
    else go();
  }

  /* ================= eventos ================= */
  document.addEventListener("click", async e => {
    const opt = e.target.closest(".picker .opt[data-id]");
    if (opt) return escolherPac(opt.closest(".picker"), opt.dataset.id);
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const { action: a, id, tipo, pid, tab } = el.dataset;
    const t = id && S.tarefas.find(x => x.id === id);
    const fichaId = modalAberto() && $("#modalCard").dataset.ficha;
    switch (a) {
      case "nav": ir(el.dataset.tab); break;
      case "filtro": S.f[el.dataset.k] = el.dataset.v; S.entrar = true; render(true); break;
      case "sair": await DB.sair(); location.reload(); break;
      case "fechar": fecharModal(); break;
      case "palette": abrirPaleta(); break;
      case "ficha": modalFicha(id); break;
      case "editarPac": abrirModal(formPaciente(pac(id))); break;
      case "novo": modalNovo(tipo, pid || ""); if (pid && $("#modalCard form")) $("#modalCard form").dataset.voltar = pid; break;
      case "inline": S.aberto = { id, foco: true }; render(true); break;
      case "fecharInline": S.aberto = null; render(true); break;
      case "concluir": concluir(id, el); break;
      case "reabrir": await acao(async () => {
        const st = t.tipo === "duvida" ? (t.resposta ? "respondida" : "aguardando_dra") : (t.tipo === "acompanhamento" && t.data_consulta ? "agendada" : "aberta");
        await DB.alterar("tarefas", id, { status: st, concluida_em: null }); if (fichaId) modalFicha(fichaId);
      }, "Reaberto"); break;
      case "visao": S.visao = el.dataset.v; try { localStorage.setItem("livia_visao", S.visao); } catch (er) { } S.entrar = true; render(true); break;
      case "pago": await acao(async () => { const tt = S.tarefas.find(x => x.id === id); S.aberto = null; await DB.alterar("tarefas", id, { pagamento: "pago", forma_pagamento: el.dataset.forma || null, pago_em: nowISO(), prazo: laminaEm(tt) ? new Date(Date.now() + CFG.prazoAgendarDias * D).toISOString() : null }); if (fichaId) modalFicha(fichaId); }, `✓ Pago no ${FORMA[el.dataset.forma] || "pagamento"} · já pode agendar`); break;
      case "usarLamina": { const k = pacoteLivre(id); if (!k) break; await acao(async () => { await DB.inserir("laminas", [{ paciente_id: id, pacote_id: k.id, enviada_em: toDateInput(new Date()), recebida_em: toDateInput(new Date()), rastreio: null, obs: "uso manual" }]); }, `✓ 1 lâmina usada · saldo ${saldoPaciente(id) - 1}`); break; }
      case "passo": { const f = el.closest("form"), i = f.querySelector("[name=n]"), n = Math.max(1, (+i.value || 1) + (+el.dataset.d)); i.value = n;
        f.querySelector("[data-lam]").textContent = `${n * CFG.laminasPorPacote} lâminas`; f.querySelector("[data-pac]").textContent = `${n} ${n === 1 ? "pacote" : "pacotes"}`; break; }
      case "trocarPac": { const pk = el.closest(".picker"), f = pk.closest("form"); pk.outerHTML = picker(""); f.querySelector(".pick-q").focus(); const cx = f.querySelector("[data-ctx=chegou]"); if (cx) cx.innerHTML = ctxChegou(""); const s = f.querySelector("[name=pacote_id]"); if (s) s.innerHTML = opcoesPacote(""); break; }
      case "pickRecente": escolherPac(el.closest(".picker"), id); break;
      case "quando": { const i = el.closest("form").querySelector("[name=data_ref]"); i.value = toLocalInput(Date.now() + (+el.dataset.h) * H); i.dispatchEvent(new Event("input", { bubbles: true })); break; }
      case "ajustarData": { const f = el.closest("form"), box = f.querySelector("[data-ajuste]"); box.classList.remove("hidden"); el.classList.add("hidden"); box.querySelector("input").focus(); break; }
      case "excluir": {
        const nomes = { pacientes: "a paciente e todo o histórico", pacotes: "o pacote", tarefas: "o lançamento" };
        if (el.dataset.armado !== "1") { el.dataset.armado = "1"; el.dataset.html = el.innerHTML; el.textContent = "Confirmar?"; el.classList.add("armado"); toast(`Toque de novo para excluir ${nomes[tab]}`); setTimeout(() => { if (el.isConnected) { el.dataset.armado = ""; el.innerHTML = el.dataset.html; el.classList.remove("armado"); } }, 4000); return; }
        await acao(async () => { await DB.excluir(tab, id); if (tab === "pacientes") fecharModal(); else if (pid) modalFicha(pid); }, "Excluído"); break;
      }
      case "impCancelar": S.imp = null; render(true); break;
      case "impConfirmar": el.disabled = true; el.textContent = "Importando..."; await confirmarImport(); S.entrar = true; render(true); break;
    }
  });
  function escolherPac(pk, id) {
    const f = pk.closest("form"); usarRecente(id);
    pk.outerHTML = picker(id);
    const s = f.querySelector("[name=pacote_id]"); if (s) s.innerHTML = opcoesPacote(id);
    const cx = f.querySelector("[data-ctx=chegou]"); if (cx) cx.innerHTML = ctxChegou(id);
    const nx = f.querySelector("input:not([type=hidden]):not([readonly]),textarea"); if (nx && matchMedia("(min-width: 641px)").matches) nx.focus();
  }

  document.addEventListener("input", e => {
    const el = e.target;
    if (el.id === "busca") { S.busca = el.value; S.focoBusca = true; render(true); return; }
    if (el.id === "palQ") { S.palSel = 0; pintarPaleta(el.value); return; }
    if (el.dataset.rascunho) { S.rascunho[el.dataset.rascunho] = el.value; return; }
    if (el.name === "data_ref" && el.closest("form[data-form=feedback]")) { const ms = new Date(el.value).getTime(), t = el.closest("form").querySelector("[data-prazo-txt]"); if (t && !isNaN(ms)) t.innerHTML = textoPrazo(Math.min(ms, Date.now())); return; }
    if (el.name === "n" && el.closest("form[data-form=pacote]")) { const n = Math.max(1, +el.value || 1), h = el.closest("form").querySelector("[data-total]"); if (h) h.textContent = `Cada pacote tem ${CFG.laminasPorPacote} lâminas · total ${n * CFG.laminasPorPacote} lâminas`; return; }
    if (el.classList.contains("pick-q")) {
      const box = el.closest(".picker").querySelector(".opts");
      const arr = el.value.trim().length >= 2 ? filtrarPacientes(el.value, 8) : [];
      box.innerHTML = arr.map((p, i) => `<div class="opt ${i === 0 ? "sel" : ""}" data-id="${p.id}">${av(p.nome, "")}<span>${esc(p.nome)}</span><small>${p.cpf ? fmtCPF(p.cpf) : fmtTel(p.telefone)}</small></div>`).join("") ||
        (el.value.trim().length >= 2 ? `<div class="opt muted" style="cursor:default">Não encontrei. Cadastre em Pacientes.</div>` : "");
      box.classList.toggle("hidden", !box.innerHTML);
    }
  });
  document.addEventListener("focusout", () => setTimeout(() => { if (S.pendRender && !digitando()) render(); }, 50));

  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (!$("#app").classList.contains("hidden")) abrirPaleta(); return; }
    if (e.key === "Escape") { if ($("#camada").innerHTML) fecharModal(); else if (S.aberto) { S.aberto = null; render(true); } return; }
    if ($("#palette")) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); S.palSel = Math.max(0, Math.min((S.palArr || []).length - 1, S.palSel + (e.key === "ArrowDown" ? 1 : -1))); pintarPaleta($("#palQ").value); }
      if (e.key === "Enter" && S.palArr && S.palArr[S.palSel]) { e.preventDefault(); modalFicha(S.palArr[S.palSel].id); }
      return;
    }
    if (e.key === "Enter" && e.target.classList && e.target.classList.contains("pick-q")) {
      e.preventDefault(); const o = e.target.closest(".picker").querySelector(".opt[data-id]"); if (o) escolherPac(o.closest(".picker"), o.dataset.id);
    }
    if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$("#app").classList.contains("hidden")) { e.preventDefault(); abrirPaleta(); }
  });

  document.addEventListener("change", async e => {
    if (e.target.id === "arquivo" && e.target.files[0]) await abrirArquivo(e.target.files[0]);
    if (e.target.dataset.map) { S.imp.map[e.target.dataset.map] = +e.target.value; render(true); }
  });
  async function abrirArquivo(f) { try { await lerArquivo(f); S.entrar = true; render(true); } catch (err) { console.error(err); toast("⚠️ Não consegui ler o arquivo: " + err.message); } }
  document.addEventListener("dragover", e => { const d = e.target.closest && e.target.closest("#dropzone"); if (d) { e.preventDefault(); d.classList.add("over"); } });
  document.addEventListener("dragleave", e => { const d = e.target.closest && e.target.closest("#dropzone"); if (d) d.classList.remove("over"); });
  document.addEventListener("drop", e => { const d = e.target.closest && e.target.closest("#dropzone"); if (d) { e.preventDefault(); d.classList.remove("over"); if (e.dataTransfer.files[0]) abrirArquivo(e.dataTransfer.files[0]); } });

  document.addEventListener("submit", async e => {
    e.preventDefault();
    if (e.target.id === "loginForm") {
      const fd = new FormData(e.target); $("#loginErro").textContent = "";
      try { const u = await DB.entrar(fd.get("email"), fd.get("senha")); await iniciar(MODO === "demo" ? "Equipe" : u); } catch (err) { $("#loginErro").textContent = err.message; }
      return;
    }
    const f = e.target.closest("form[data-form]");
    if (!f) return;
    const pid = f.querySelector("[name=paciente_id]"); if (pid && pid.value) usarRecente(pid.value);
    const b = f.querySelector("[type=submit]"); if (b) b.disabled = true;
    const inline = f.dataset.inline;
    if (document.activeElement) document.activeElement.blur();
    if (f.dataset.form === "responder") delete S.rascunho[inline];
    await salvar(f.dataset.form, new FormData(f), f);
    if (inline) { S.aberto = null; render(true); }
    if (b && b.isConnected) b.disabled = false;
  });

  /* ================= início ================= */
  async function iniciar(user) {
    S.eu = user || "";
    $("#login").classList.add("hidden"); $("#app").classList.remove("hidden");
    $("#euNome").textContent = S.eu || "Equipe"; $("#euAv").outerHTML = av(S.eu || "Equipe").replace('class="av ', 'id="euAv" class="av ');
    if (MODO === "supabase") $("[data-action=sair]").classList.remove("hidden");
    renderNav();
    $("#view").innerHTML = `<p class="muted" style="padding:40px 0">Carregando...</p>`;
    if (MODO === "artefato") {
      // os dados chegam ao vivo: quando alguém da equipe lança algo, a tela atualiza sozinha
      let pronto = false, t;
      const lento = setTimeout(() => { if (!pronto) $("#view").innerHTML = `<p class="muted" style="padding:40px 0">Os dados estão demorando para chegar. Confira a internet; a tela atualiza sozinha.</p>`; }, 10e3);
      DB.assinar(ok => {
        if (!ok) return;
        const primeira = !pronto; if (primeira) { pronto = true; clearTimeout(lento); }
        clearTimeout(t); t = setTimeout(async () => { await carregar(); if (primeira) S.entrar = true; if (!(S.tab === "importar" && S.imp)) render(primeira); }, 60);
      }, e => { clearTimeout(lento); $("#view").innerHTML = `<div class="ph"><div><h2>Sem acesso aos dados</h2><p>Peça a quem compartilhou esta página acesso de Colaborador. (${esc(e && e.code || "erro")})</p></div></div>`; });
    } else {
      try { await carregar(); S.entrar = true; render(true); } catch (e) { $("#view").innerHTML = `<p class="erro">Erro ao carregar: ${esc(e.message)}</p>`; }
    }
    // atualiza os relógios (anéis e prazos) a cada minuto
    setInterval(() => { if (!modalAberto() && !S.aberto && S.tab !== "importar") render(); }, 60e3);
  }
  (async () => {
    if (CFG.supabaseUrl && CFG.supabaseAnonKey) { MODO = "supabase"; DB = supaDB(); }
    else if (window.claude && typeof window.claude.use === "function") {
      $("#app").classList.remove("hidden"); $("#view").innerHTML = `<p class="muted" style="padding:40px 0">Conectando...</p>`;
      const [db, userNs] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
      if (db) {
        MODO = "artefato"; DB = artDB(db, userNs);
        const me = userNs ? await userNs.me() : null;
        return iniciar((me && me.name) || "");
      }
      $("#view").innerHTML = `<div class="ph"><div><h2>Sem acesso aos dados</h2><p>Entre na sua conta Claude e peça a quem compartilhou esta página acesso de <b>Colaborador</b>.</p></div></div>`;
      return;
    } else { MODO = "demo"; DB = demoDB(); $("#loginForm [name=email]").value = "demo@consultorio"; $("#loginForm [name=senha]").value = "demo"; }
    const u = await DB.sessao();
    if (u) iniciar(MODO === "demo" ? "Equipe" : u); else $("#login").classList.remove("hidden");
  })();
})();
