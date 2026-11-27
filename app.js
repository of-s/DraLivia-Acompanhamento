/* Acompanhamento de Pacientes · Dra. Lívia
   Front-end estático. Dados no Supabase (ou em modo demonstração no navegador). */
(() => {
  const CFG = Object.assign({
    nome: "Dra. Lívia", supabaseUrl: "", supabaseAnonKey: "",
    prazoFeedbackHoras: 72, prazoDuvidaHoras: 48, prazoAgendarDias: 7, laminasPorPacote: 1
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
        if (tab === "pacotes") db.laminas.forEach(l => { if (l.pacote_id === id) l.pacote_id = null; });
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
        if (tab === "pacotes") for (const l of [...cache.laminas.values()]) if (l.pacote_id === id) await this.alterar("laminas", l.id, { pacote_id: null });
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
    const ago = ms => new Date(Date.now() - ms).toISOString();
    const P = (nome, cpf, tel) => ({ id: uid(), nome, cpf, telefone: tel, email: "", obs: "", criado_em: nowISO(), criado_por: "exemplo" });
    const p = [
      P("Ana Beatriz Souza (exemplo)", "52998224725", "21987654321"),
      P("Carla Mendes Oliveira (exemplo)", "11144477735", "21991234567"),
      P("Juliana Ferreira Lima (exemplo)", "39053344705", "11988887777"),
      P("Patrícia Rocha Alves (exemplo)", "86288366757", "")
    ];
    const pk = [
      { id: uid(), paciente_id: p[1].id, data_compra: toDateInput(ago(40 * D)), qtd_laminas: 1, descricao: "Pacote 1", obs: "" },
      { id: uid(), paciente_id: p[1].id, data_compra: toDateInput(ago(40 * D)), qtd_laminas: 1, descricao: "Pacote 2", obs: "" },
      { id: uid(), paciente_id: p[1].id, data_compra: toDateInput(ago(40 * D)), qtd_laminas: 1, descricao: "Pacote 3", obs: "" }
    ];
    const lm = [
      { id: uid(), paciente_id: p[1].id, pacote_id: pk[0].id, enviada_em: toDateInput(ago(20 * D)), recebida_em: toDateInput(ago(9 * D)), rastreio: "BR123456789BR", obs: "" },
      { id: uid(), paciente_id: p[2].id, pacote_id: null, enviada_em: toDateInput(ago(5 * D)), recebida_em: null, rastreio: "", obs: "Avulsa" }
    ];
    const T = (o) => ({ id: uid(), status: "aberta", resposta: "", data_consulta: null, lamina_id: null, concluida_em: null, criado_em: nowISO(), criado_por: "exemplo", ...o });
    const tf = [
      T({ paciente_id: p[0].id, tipo: "feedback", descricao: "Consulta online", data_ref: ago(80 * H), prazo: new Date(Date.now() - 8 * H).toISOString() }),
      T({ paciente_id: p[3].id, tipo: "feedback", descricao: "Retorno presencial", data_ref: ago(60 * H), prazo: new Date(Date.now() + 12 * H).toISOString() }),
      T({ paciente_id: p[2].id, tipo: "duvida", status: "aguardando_dra", descricao: "Posso tomar o manipulado junto com o anticoncepcional?", data_ref: ago(30 * H), prazo: new Date(Date.now() + 18 * H).toISOString() }),
      T({ paciente_id: p[0].id, tipo: "duvida", status: "respondida", descricao: "Qual o melhor horário para a coleta?", resposta: "Pela manhã, em jejum.", data_ref: ago(50 * H), prazo: ago(2 * H) }),
      T({ paciente_id: p[1].id, tipo: "acompanhamento", descricao: "Agendar consulta após recebimento da lâmina", lamina_id: lm[0].id, data_ref: lm[0].recebida_em + "T12:00:00", prazo: new Date(new Date(lm[0].recebida_em + "T12:00").getTime() + 7 * D).toISOString() })
    ];
    return { pacientes: p, pacotes: pk, laminas: lm, tarefas: tf };
  }

  /* ================= estado ================= */
  const S = { pacientes: [], pacotes: [], laminas: [], tarefas: [], tab: "hoje", busca: "", verConcluidas: false, imp: null };
  const pac = id => S.pacientes.find(p => p.id === id) || { nome: "(paciente removida)" };
  const abertas = tipo => S.tarefas.filter(t => t.tipo === tipo && t.status !== "concluida");
  const porPrazo = (a, b) => new Date(a.prazo || 8.64e15) - new Date(b.prazo || 8.64e15);
  const enviadas = pacoteId => S.laminas.filter(l => l.pacote_id === pacoteId).length;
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
  async function salvar(tipo, fd, formEl) {
    const v = Object.fromEntries(fd.entries());
    if ("paciente_id" in v && !v.paciente_id) { toast("Escolha a paciente na lista."); return; }
    const pid = v.paciente_id;
    const voltar = formEl.dataset.voltar;
    const fim = () => { fecharModal(); if (voltar) modalFicha(voltar); };
    const ins = (tab, rows, msg) => acao(async () => { await DB.inserir(tab, rows); fim(); }, msg);
    switch (tipo) {
      case "feedback": {
        const ref = new Date(v.data_ref);
        return ins("tarefas", [{ paciente_id: pid, tipo, status: "aberta", descricao: v.descricao, data_ref: ref.toISOString(), prazo: new Date(ref.getTime() + CFG.prazoFeedbackHoras * H).toISOString() }], "✓ Feedback lançado");
      }
      case "duvida": {
        const ref = new Date(v.data_ref);
        return ins("tarefas", [{ paciente_id: pid, tipo, status: "aguardando_dra", descricao: v.descricao, data_ref: ref.toISOString(), prazo: new Date(ref.getTime() + CFG.prazoDuvidaHoras * H).toISOString() }], "✓ Dúvida enviada para a Dra.");
      }
      case "acompanhamento": {
        const ref = new Date(v.data_ref + "T12:00");
        return ins("tarefas", [{ paciente_id: pid, tipo, status: "aberta", descricao: v.descricao, data_ref: ref.toISOString(), prazo: new Date(ref.getTime() + CFG.prazoAgendarDias * D).toISOString() }], "✓ Acompanhamento lançado");
      }
      case "pacote": {
        const n = Math.max(1, +v.n || 1), ja = pacotesDe(pid).length;
        const rows = Array.from({ length: n }, (_, i) => ({ paciente_id: pid, data_compra: v.data_compra, qtd_laminas: Math.max(1, +v.qtd_laminas || 1), descricao: "Pacote " + (ja + i + 1), obs: v.obs || null }));
        return ins("pacotes", rows, `✓ ${n} pacote(s) lançado(s)`);
      }
      case "lamina":
        return ins("laminas", [{ paciente_id: pid, pacote_id: v.pacote_id || null, enviada_em: v.enviada_em, rastreio: v.rastreio || null, obs: v.obs || null }], "✓ Envio registrado");
      case "paciente": {
        const cpf = so(v.cpf) || null;
        if (cpf && cpf.length !== 11) { toast("CPF precisa ter 11 números."); return; }
        if (cpf && S.pacientes.some(p => p.cpf === cpf && p.id !== v.id)) { toast("Já existe paciente com esse CPF."); return; }
        const row = { nome: v.nome.trim(), cpf, telefone: so(v.telefone) || null, email: v.email || null, obs: v.obs || null };
        return acao(async () => { if (v.id) await DB.alterar("pacientes", v.id, row); else await DB.inserir("pacientes", [row]); fecharModal(); if (v.id) modalFicha(v.id); }, cpf && !cpfValido(cpf) ? "Salvo, mas confira o CPF (dígito inválido)" : "✓ Paciente salva");
      }
      case "responder":
        return acao(async () => { await DB.alterar("tarefas", v.id, { resposta: v.resposta, status: "respondida" }); fim(); }, "✓ Resposta salva, equipe vai repassar");
      case "agendar":
        return acao(async () => { await DB.alterar("tarefas", v.id, { data_consulta: new Date(v.data_consulta).toISOString(), status: "agendada" }); fim(); }, "✓ Consulta agendada");
      case "receber":
        return acao(async () => {
          const l = S.laminas.find(x => x.id === v.id);
          await DB.alterar("laminas", v.id, { recebida_em: v.recebida_em });
          if (v.criar) {
            const ref = new Date(v.recebida_em + "T12:00");
            await DB.inserir("tarefas", [{ paciente_id: l.paciente_id, tipo: "acompanhamento", status: "aberta", lamina_id: l.id, descricao: "Agendar consulta após recebimento da lâmina", data_ref: ref.toISOString(), prazo: new Date(ref.getTime() + CFG.prazoAgendarDias * D).toISOString() }]);
          }
          fim();
        }, v.criar ? "✓ Recebida · acompanhamento criado" : "✓ Recebida");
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
    reabrir: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'
  };
  const ic = (n, c = "") => `<svg class="ic ${c}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;
  const PAGINAS = {
    inicio: { t: "Início", i: "home" }, feedback: { t: "Feedback 72h", i: "feedback", curto: "Feedback" },
    consultas: { t: "Consultas", i: "cal" }, laminas: { t: "Lâminas", i: "lamina" },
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
    feedback: "Olá, {nome}! Tudo bem? Aqui é da equipe da Dra. Lívia. Passando para saber como você está depois do atendimento. 💜",
    consulta: "Olá, {nome}! Aqui é da equipe da Dra. Lívia. Vimos que sua lâmina chegou. Vamos agendar sua consulta de acompanhamento? Qual dia e horário ficam melhores para você?",
    resposta: "Olá, {nome}! A Dra. Lívia respondeu sua dúvida:\n\n{resposta}"
  }, CFG.mensagens || {});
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
  const acAg = () => abertas("acompanhamento").filter(t => t.status !== "agendada");
  const acMarc = () => abertas("acompanhamento").filter(t => t.status === "agendada");
  const transito = () => S.laminas.filter(l => !l.recebida_em);
  const comSaldo = () => S.pacientes.filter(p => saldoPaciente(p.id) > 0);

  function contagens() {
    const f = fb(), a = acAg();
    return {
      feedback: { n: f.length, late: f.filter(atrasada).length },
      consultas: { n: a.length, late: a.filter(atrasada).length },
      laminas: { n: comSaldo().reduce((s, p) => s + saldoPaciente(p.id), 0) + transito().length, late: 0 },
      duvidas: { n: dvDra().length + dvRep().length, late: [...dvDra(), ...dvRep()].filter(atrasada).length }
    };
  }

  function renderNav() {
    const c = contagens();
    const item = k => { const n = c[k]; return n ? `<span class="cnt ${n.late ? "late" : ""}">${n.late || n.n}</span>` : ""; };
    $("#sidenav").innerHTML = Object.entries(PAGINAS).filter(([k]) => k !== "importar").map(([k, p]) =>
      `<button class="nav-i ${S.tab === k || (k === "pacientes" && S.tab === "importar") ? "on" : ""}" data-action="nav" data-tab="${k}">${ic(p.i)}${p.t}${c[k] ? item(k) : ""}</button>`).join("");
    $("#bottomnav").innerHTML = ["inicio", "feedback", "consultas", "laminas", "duvidas"].map(k => {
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
    const f = { inicio: vInicio, feedback: vFeedback, consultas: vConsultas, laminas: vLaminas, duvidas: vDuvidas, pacientes: vPacientes, importar: vImportar }[S.tab];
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
      meta = `<span>${ic("feedback", "sm")} Feedback</span><span>atendida ${fmtDH(t.data_ref)}</span>`;
      acts = t.status === "concluida" ? `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>`
        : wa(msg("feedback", p)) + `<button class="btn done" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Feedback dado</button>`;
    } else if (t.tipo === "acompanhamento") {
      lead = `<div class="leadic ${e === "late" ? "late" : ""}">${ic("cal")}</div>`;
      meta = t.status === "agendada" ? `<span class="chip ok">${ic("cal", "sm")}${diaHora(t.data_consulta)}</span>` : `<span>lâmina recebida ${fmtData(t.data_ref)}</span>`;
      if (t.status === "concluida") acts = `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>`;
      else if (t.status === "agendada") acts = `<button class="btn sm" data-action="inline" data-id="${t.id}">Remarcar</button><button class="btn done sm" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Consulta feita</button>`;
      else acts = wa(msg("consulta", p)) + `<button class="btn pri" data-action="inline" data-id="${t.id}">${ic("cal", "sm")}Agendar</button>`;
      if (aberto) inline = `<form class="inline" data-form="agendar" data-inline="${t.id}"><input type="hidden" name="id" value="${t.id}"/>
        <label>Dia e hora da consulta<input type="datetime-local" name="data_consulta" required value="${t.data_consulta ? toLocalInput(t.data_consulta) : ""}"/></label>
        <button class="btn pri" type="submit">${ic("check", "sm")}Confirmar</button><button class="btn ghost" type="button" data-action="fecharInline">Cancelar</button></form>`;
    } else {
      lead = `<div class="leadic ${e === "late" ? "late" : ""}">${ic("duvida")}</div>`;
      meta = `<span>dúvida ${t.status === "respondida" ? "respondida" : "para a Dra."}</span>`;
      acts = t.status === "aguardando_dra" ? `<button class="btn pri" data-action="nav" data-tab="duvidas">Responder</button>`
        : t.status === "respondida" ? `<button class="btn done" data-action="nav" data-tab="duvidas">Repassar</button>` : "";
    }
    const prazo = t.status === "concluida" || t.status === "agendada" ? "" : chipPrazo(t);
    return `<article class="card ${e === "late" && t.status !== "concluida" ? "late" : ""}" data-card="${t.id}">
      <div class="lead">${lead}</div>
      <div class="body"><button class="nome" data-action="ficha" data-id="${t.paciente_id}">${esc(p.nome)}</button><div class="meta">${meta}${prazo}</div></div>
      <div class="acts">${acts}</div>
      ${t.descricao && !opt.semDesc ? `<div class="desc">${esc(t.descricao)}</div>` : ""}${inline}</article>`;
  }
  const lista = (arr, vz) => arr.length ? `<div class="stack stag">${arr.map(t => cartao(t)).join("")}</div>` : vz;

  /* ---------- Início ---------- */
  function vInicio() {
    const c = contagens(), hr = new Date().getHours();
    const pend = [...fb(), ...dvDra(), ...dvRep(), ...acAg()];
    const late = pend.filter(atrasada).sort(porPrazo);
    const hoje = pend.filter(t => !atrasada(t) && t.prazo && new Date(t.prazo) - Date.now() < D).sort(porPrazo);
    const data = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
    const frase = late.length ? `<span class="chip late"><span class="pt"></span>${late.length} atrasada${late.length > 1 ? "s" : ""}</span> Comece por elas, estão logo abaixo.`
      : hoje.length ? `<span class="chip soon">${hoje.length} vence${hoje.length > 1 ? "m" : ""} hoje</span> Nada atrasado até agora.`
      : `<span class="chip ok">${ic("check", "sm")}tudo em dia</span> Nenhuma pendência urgente. Bom trabalho!`;
    const faces = arr => `<span class="faces">${arr.slice(0, 3).map(t => av(pac(t.paciente_id || t.id).nome)).join("")}</span>`;
    const tile = (k, icon, n, label, sub, rostos, alerta) => `<button class="tile ${alerta ? "alerta" : ""}" data-action="nav" data-tab="${k}">
      <span class="top"><span class="bolota">${ic(icon)}</span><span class="seta">${ic("seta", "sm")}</span></span>
      <span class="n num" data-count="${n}">${n}</span><span class="l">${label}</span><span class="s">${rostos || ""}${sub}</span></button>`;
    const tr = transito();
    return `<section class="hero"><p class="eyebrow">${data}</p><h2>${hr < 12 ? "Bom dia" : hr < 18 ? "Boa tarde" : "Boa noite"}${S.eu ? `, <em>${esc(primeiroNome(S.eu))}</em>` : ""}</h2><p class="resumo">${frase}</p></section>
      <div class="tiles">
        ${tile("feedback", "feedback", c.feedback.n, "Feedbacks pendentes", c.feedback.late ? `<span class="chip late">${c.feedback.late} atrasado${c.feedback.late > 1 ? "s" : ""}</span>` : "prazo de 72h", faces(fb().sort(porPrazo)), c.feedback.late)}
        ${tile("consultas", "cal", c.consultas.n, "Consultas a agendar", c.consultas.late ? `<span class="chip late">${c.consultas.late} fora do prazo</span>` : `${acMarc().length} já agendada${acMarc().length === 1 ? "" : "s"}`, faces(acAg().sort(porPrazo)), c.consultas.late)}
        ${tile("laminas", "lamina", comSaldo().reduce((s, p) => s + saldoPaciente(p.id), 0), "Lâminas a enviar", `${tr.length} em trânsito`, "", false)}
        ${tile("duvidas", "duvida", dvDra().length, "Dúvidas para a Dra.", dvRep().length ? `<span class="chip marca">${dvRep().length} para repassar</span>` : "nenhuma para repassar", faces(dvDra()), c.duvidas.late)}
      </div>
      <section class="sec"><div class="sec-h"><h3>Fila de hoje</h3><span class="c">${late.length + hoje.length}</span><span class="sp"></span><span class="muted small">atrasados primeiro</span></div>
        ${lista([...late, ...hoje], vazio("Tudo em dia ✨", `<span class="small">Nada atrasado e nada vencendo nas próximas 24h.</span>`))}</section>
      ${tr.length ? `<section class="sec"><div class="sec-h"><h3>Lâminas em trânsito</h3><span class="c">${tr.length}</span><span class="sp"></span><button class="btn sm ghost" data-action="nav" data-tab="laminas">Ver todas ${ic("seta", "sm")}</button></div>
        <div class="stack stag">${tr.sort((a, b) => (a.enviada_em || "").localeCompare(b.enviada_em || "")).slice(0, 4).map(cartaoLamina).join("")}</div></section>` : ""}`;
  }

  /* ---------- Feedback ---------- */
  function vFeedback() {
    const f = fb().sort(porPrazo), concl = S.tarefas.filter(t => t.tipo === "feedback" && t.status === "concluida").sort((a, b) => new Date(b.concluida_em) - new Date(a.concluida_em)).slice(0, 40);
    let corpo;
    if (S.f.feedback === "done") corpo = lista(concl, vazio("Nenhum feedback concluído ainda", "", "feedback"));
    else {
      const g = (t, arr) => arr.length ? `<section class="sec" style="margin-top:22px"><div class="sec-h"><h3>${t}</h3><span class="c">${arr.length}</span></div>${lista(arr)}</section>` : "";
      corpo = f.length ? g("Atrasados", f.filter(t => estado(t) === "late")) + g("Vencem em 24h", f.filter(t => estado(t) === "soon")) + g("No prazo", f.filter(t => estado(t) === "ok"))
        : vazio("Nenhum feedback pendente", `<span class="small">Lance um novo pelo botão + quando atender alguém.</span>`);
    }
    return ph("Feedback 72h", `Cada paciente atendida recebe um retorno em até ${CFG.prazoFeedbackHoras}h. O anel mostra quanto tempo ainda resta.`,
      `<button class="btn pri" data-action="novo" data-tipo="feedback">${ic("plus", "sm")}Novo feedback</button>`) +
      seg("feedback", [["pend", "Pendentes", f.length], ["done", "Concluídos", null]]) + corpo;
  }

  /* ---------- Consultas (acompanhamento) ---------- */
  function vConsultas() {
    const a = acAg().sort(porPrazo), g = acMarc().sort((x, y) => new Date(x.data_consulta) - new Date(y.data_consulta));
    const feitas = S.tarefas.filter(t => t.tipo === "acompanhamento" && t.status === "concluida").sort((x, y) => new Date(y.concluida_em) - new Date(x.concluida_em)).slice(0, 30);
    const col = (titulo, n, step, arr, vz) => `<div class="col"><div class="col-h"><span class="step">${step}</span>${titulo}<span class="c">${n}</span></div>${arr.length ? `<div class="stack stag">${arr.map(t => cartao(t)).join("")}</div>` : `<div class="vazio">${vz}</div>`}</div>`;
    return ph("Consultas", `Depois que a paciente recebe a lâmina, ela tem ${CFG.prazoAgendarDias} dias para agendar a consulta de acompanhamento.`,
      `<button class="btn pri" data-action="novo" data-tipo="acompanhamento">${ic("plus", "sm")}Novo acompanhamento</button>`) +
      seg("consultas", [["abertas", "Em andamento", a.length + g.length], ["feitas", "Realizadas", null]]) +
      (S.f.consultas === "feitas" ? lista(feitas, vazio("Nenhuma consulta realizada ainda", "", "cal"))
        : `<div class="board two">${col("A agendar", a.length, 1, a, "Ninguém esperando agendamento.")}${col("Agendadas", g.length, 2, g, "Nenhuma consulta marcada.")}</div>`);
  }

  /* ---------- Lâminas ---------- */
  function cartaoLamina(l) {
    const p = pac(l.paciente_id), dias = Math.floor((Date.now() - new Date(l.enviada_em + "T12:00")) / D), aberto = S.aberto && S.aberto.id === l.id;
    return `<article class="card" data-card="${l.id}"><div class="body"><button class="nome" data-action="ficha" data-id="${l.paciente_id}">${esc(p.nome)}</button>
      <div class="meta"><span>${ic("box", "sm")} enviada ${dias <= 0 ? "hoje" : `há ${dias} dia${dias > 1 ? "s" : ""}`}</span>${l.rastreio ? `<span class="chip">${esc(l.rastreio)}</span>` : ""}${l.pacote_id ? "" : `<span class="chip">avulsa</span>`}</div></div>
      <div class="acts">${aberto ? "" : `<button class="btn pri sm" data-action="inline" data-id="${l.id}">${ic("check", "sm")}Recebida</button>`}</div>
      ${aberto ? `<form class="inline" data-form="receber" data-inline="${l.id}"><input type="hidden" name="id" value="${l.id}"/>
        <label>Recebida em<input type="date" name="recebida_em" value="${toDateInput(new Date())}" required/></label>
        <label class="check" style="flex-basis:100%"><input type="checkbox" name="criar" checked/> Criar consulta a agendar (prazo ${CFG.prazoAgendarDias} dias)</label>
        <button class="btn pri" type="submit">Confirmar</button><button class="btn ghost" type="button" data-action="fecharInline">Cancelar</button></form>` : ""}</article>`;
  }
  function cartaoSaldo(p) {
    const ks = pacotesDe(p.id), aberto = S.aberto && S.aberto.id === "envio-" + p.id;
    const dots = ks.flatMap(k => Array.from({ length: k.qtd_laminas }, (_, i) => i < enviadas(k.id)));
    const prox = ks.find(k => saldoPacote(k) > 0);
    return `<article class="card" data-card="envio-${p.id}"><div class="body"><button class="nome" data-action="ficha" data-id="${p.id}">${esc(p.nome)}</button>
      <div class="meta"><span>${ks.length} pacote${ks.length > 1 ? "s" : ""} · <b>${saldoPaciente(p.id)}</b> a enviar</span></div>
      <div class="dots" title="Cheio = já enviada">${dots.map(x => `<i class="${x ? "" : "livre"}"></i>`).join("")}</div></div>
      <div class="acts">${aberto ? "" : `<button class="btn pri sm" data-action="inline" data-id="envio-${p.id}">${ic("send", "sm")}Enviar lâmina</button>`}</div>
      ${aberto ? `<form class="inline" data-form="lamina" data-inline="envio-${p.id}"><input type="hidden" name="paciente_id" value="${p.id}"/><input type="hidden" name="pacote_id" value="${prox ? prox.id : ""}"/>
        <label>Enviada em<input type="date" name="enviada_em" value="${toDateInput(new Date())}" required/></label>
        <label>Rastreio (opcional)<input name="rastreio" placeholder="BR123..."/></label>
        <button class="btn pri" type="submit">Registrar envio</button><button class="btn ghost" type="button" data-action="fecharInline">Cancelar</button></form>` : ""}</article>`;
  }
  function vLaminas() {
    const saldo = comSaldo().sort((a, b) => norm(a.nome).localeCompare(norm(b.nome))), tr = transito().sort((a, b) => (a.enviada_em || "").localeCompare(b.enviada_em || ""));
    const rec = S.laminas.filter(l => l.recebida_em && Date.now() - new Date(l.recebida_em + "T12:00") < 30 * D).sort((a, b) => b.recebida_em.localeCompare(a.recebida_em));
    const recCard = l => { const t = S.tarefas.find(x => x.lamina_id === l.id), p = pac(l.paciente_id);
      const st = !t ? `<span class="chip">sem consulta</span>` : t.status === "agendada" ? `<span class="chip ok">consulta ${diaHora(t.data_consulta)}</span>` : t.status === "concluida" ? `<span class="chip ok">consulta feita</span>` : `<span class="chip ${estado(t) === "late" ? "late" : "soon"}">agendar consulta</span>`;
      return `<article class="card"><div class="body"><button class="nome" data-action="ficha" data-id="${l.paciente_id}">${esc(p.nome)}</button><div class="meta"><span>recebida ${fmtData(l.recebida_em)}</span>${st}</div></div></article>`; };
    const col = (step, titulo, n, corpo, vz) => `<div class="col"><div class="col-h"><span class="step">${step}</span>${titulo}<span class="c">${n}</span></div>${n ? `<div class="stack stag">${corpo}</div>` : `<div class="vazio">${vz}</div>`}</div>`;
    return ph("Lâminas", "A jornada de cada lâmina, do pacote comprado até a consulta.", `<button class="btn" data-action="novo" data-tipo="lamina">${ic("send", "sm")}Envio avulso</button><button class="btn pri" data-action="novo" data-tipo="pacote">${ic("plus", "sm")}Novo pacote</button>`) +
      `<div class="fluxo"><span>${ic("box", "sm")}Pacote comprado</span>${ic("seta", "sm")}<span>${ic("send", "sm")}Lâmina enviada</span>${ic("seta", "sm")}<span>${ic("check", "sm")}Recebida</span>${ic("seta", "sm")}<span>${ic("cal", "sm")}Consulta</span></div>
      <div class="board">${col(1, "Para enviar", saldo.length, saldo.map(cartaoSaldo).join(""), "Nenhum pacote com saldo.")}
        ${col(2, "Em trânsito", tr.length, tr.map(cartaoLamina).join(""), "Nenhuma lâmina a caminho.")}
        ${col(3, "Recebidas (30 dias)", rec.length, rec.map(recCard).join(""), "Nenhuma recebida nos últimos 30 dias.")}</div>`;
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
    const agora = toLocalInput(new Date()), hoje = toDateInput(new Date());
    if (tipo === "menu") {
      const op = (t, icon, titulo, sub) => `<button data-action="novo" data-tipo="${t}"><span class="leadic">${ic(icon)}</span><b>${titulo}</b><span>${sub}</span></button>`;
      return abrirModal(`<h2>O que aconteceu?</h2><div class="menu-novo">
        ${op("feedback", "feedback", "Atendi uma paciente", "Feedback em 72h")}${op("duvida", "duvida", "Dúvida para a Dra.", "A Dra. responde no app")}
        ${op("pacote", "box", "Comprou pacote", "Lâminas para enviar")}${op("lamina", "send", "Enviei uma lâmina", "Desconta do pacote")}
        ${op("acompanhamento", "cal", "Recebeu a lâmina", "Agendar consulta")}${op("paciente", "user", "Nova paciente", "Cadastro rápido")}</div>`);
    }
    const M = {
      feedback: () => form("Novo feedback", "feedback", `${picker(pid)}
        <label>Quando foi o atendimento<input type="datetime-local" name="data_ref" value="${agora}" required/></label>
        <div class="quickset"><button type="button" class="btn sm" data-action="quando" data-h="0">Agora</button><button type="button" class="btn sm" data-action="quando" data-h="-24">Ontem</button><button type="button" class="btn sm" data-action="quando" data-h="-48">Anteontem</button></div>
        <p class="hint">O prazo de ${CFG.prazoFeedbackHoras}h começa a contar daqui.</p>
        <label>O que foi feito (opcional)<input name="descricao" placeholder="Consulta online, retorno, resultado de exame..."/></label>`),
      duvida: () => form("Dúvida para a Dra.", "duvida", `${picker(pid)}
        <label>A dúvida da paciente<textarea name="descricao" required placeholder="Escreva como a paciente perguntou"></textarea></label>
        <label>Quando perguntou<input type="datetime-local" name="data_ref" value="${agora}" required/></label>`),
      acompanhamento: () => form("Recebeu a lâmina", "acompanhamento", `${picker(pid)}
        <label>Lâmina recebida em<input type="date" name="data_ref" value="${hoje}" required/></label>
        <p class="hint">Ela entra em Consultas com prazo de ${CFG.prazoAgendarDias} dias para agendar.</p>
        <input type="hidden" name="descricao" value="Agendar consulta após recebimento da lâmina"/>`),
      pacote: () => form("Novo pacote de lâminas", "pacote", `${picker(pid)}
        <div class="row2"><label>Quantos pacotes<input type="number" name="n" min="1" value="1" required/></label>
        <label>Lâminas em cada pacote<input type="number" name="qtd_laminas" min="1" value="${CFG.laminasPorPacote}" required/></label></div>
        <label>Data da compra<input type="date" name="data_compra" value="${hoje}" required/></label>
        <label>Observação (opcional)<input name="obs" placeholder="Pago via Pix, NF emitida..."/></label>`),
      lamina: () => form("Envio de lâmina", "lamina", `${picker(pid)}
        <label>Descontar de<select name="pacote_id">${opcoesPacote(pid)}</select></label>
        <div class="row2"><label>Enviada em<input type="date" name="enviada_em" value="${hoje}" required/></label>
        <label>Rastreio (opcional)<input name="rastreio"/></label></div>`),
      paciente: () => formPaciente()
    };
    abrirModal(M[tipo]());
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
    const ks = pacotesDe(id), ls = S.laminas.filter(l => l.paciente_id === id).sort((a, b) => b.enviada_em.localeCompare(a.enviada_em));
    const ts = S.tarefas.filter(t => t.paciente_id === id).sort((a, b) => new Date(b.data_ref) - new Date(a.data_ref));
    const comp = ks.reduce((s, k) => s + k.qtd_laminas, 0), env = ks.reduce((s, k) => s + enviadas(k.id), 0);
    const rot = { feedback: "Feedback", duvida: "Dúvida", acompanhamento: "Consulta de acompanhamento" };
    const stTxt = t => t.status === "concluida" ? `<span class="chip ok">concluído ${fmtData(t.concluida_em)}</span>` : t.status === "agendada" ? `<span class="chip ok">${diaHora(t.data_consulta)}</span>` : t.status === "respondida" ? `<span class="chip marca">respondida, repassar</span>` : chipPrazo(t);
    const itemTL = t => `<li class="${t.status === "concluida" ? "feito" : estado(t) === "late" && t.status !== "agendada" ? "late" : ""}"><div class="t">${rot[t.tipo]}</div>
      <div class="m">${fmtDH(t.data_ref)} ${stTxt(t)}</div>${t.descricao ? `<div class="small" style="margin-top:4px;white-space:pre-wrap">${esc(t.descricao)}</div>` : ""}${t.resposta ? `<div class="bolha dra small" style="margin-top:6px"><small>Dra. Lívia</small>${esc(t.resposta)}</div>` : ""}
      <div class="acts">${t.status === "concluida" ? `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>` : t.tipo === "feedback" || t.status === "respondida" || t.status === "agendada" ? `<button class="btn sm done" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Concluir</button>` : ""}
      <button class="btn sm ghost danger" data-action="excluir" data-tab="tarefas" data-id="${t.id}" data-pid="${id}">${ic("trash", "sm")}</button></div></li>`;
    abrirModal(`<div class="ficha-h">${av(p.nome)}<div><h2>${esc(p.nome)}</h2><div class="sub">${p.cpf ? "CPF " + fmtCPF(p.cpf) : "sem CPF"}${p.telefone ? " · " + fmtTel(p.telefone) : ""}${p.email ? " · " + esc(p.email) : ""}</div></div></div>
      ${p.obs ? `<p class="small" style="white-space:pre-wrap">${esc(p.obs)}</p>` : ""}
      <div class="ficha-acts">${p.telefone ? `<a class="btn wa sm" href="${waLink(p.telefone)}" target="_blank" rel="noopener">${ic("wa", "sm")}WhatsApp</a>` : ""}
        <button class="btn sm" data-action="novo" data-tipo="feedback" data-pid="${id}">${ic("feedback", "sm")}Feedback</button>
        <button class="btn sm" data-action="novo" data-tipo="duvida" data-pid="${id}">${ic("duvida", "sm")}Dúvida</button>
        <button class="btn sm" data-action="novo" data-tipo="pacote" data-pid="${id}">${ic("box", "sm")}Pacote</button>
        <button class="btn sm" data-action="novo" data-tipo="lamina" data-pid="${id}">${ic("send", "sm")}Envio</button>
        <button class="btn sm" data-action="novo" data-tipo="acompanhamento" data-pid="${id}">${ic("cal", "sm")}Recebeu lâmina</button>
        <button class="btn sm ghost" data-action="editarPac" data-id="${id}">${ic("edit", "sm")}Editar</button></div>
      <section class="sec" style="margin-top:20px"><div class="sec-h"><h3>Lâminas</h3>${ks.length ? `<span class="c">${env} de ${comp} enviadas</span>` : ""}</div>
        ${ks.length ? `<div class="dots" style="margin:0 0 12px">${ks.flatMap(k => Array.from({ length: k.qtd_laminas }, (_, i) => `<i class="${i < enviadas(k.id) ? "" : "livre"}"></i>`)).join("")}</div>
        <div class="tbl-wrap"><table class="mini-t"><tr><th>Pacote</th><th>Compra</th><th class="num">Saldo</th><th></th></tr>${ks.map(k => `<tr><td>${esc(k.descricao || "Pacote")}${k.obs ? `<div class="muted small">${esc(k.obs)}</div>` : ""}</td><td>${fmtData(k.data_compra)}</td><td class="num">${saldoPacote(k)} de ${k.qtd_laminas}</td>
          <td style="text-align:right"><button class="btn sm ghost danger" data-action="excluir" data-tab="pacotes" data-id="${k.id}" data-pid="${id}" title="Excluir pacote">${ic("trash", "sm")}</button></td></tr>`).join("")}</table></div>` : `<p class="muted small">Nenhum pacote.</p>`}
        ${ls.length ? `<div class="tbl-wrap" style="margin-top:10px"><table class="mini-t"><tr><th>Envio</th><th>Rastreio</th><th>Recebida</th></tr>${ls.map(l => `<tr><td>${fmtData(l.enviada_em)}</td><td>${esc(l.rastreio || "")}</td><td>${l.recebida_em ? fmtData(l.recebida_em) : `<button class="btn sm" data-action="recebidaFicha" data-id="${l.id}">Marcar</button>`}</td></tr>`).join("")}</table></div>` : ""}</section>
      <section class="sec" style="margin-top:22px"><div class="sec-h"><h3>Linha do tempo</h3></div>${ts.length ? `<ul class="tl">${ts.map(itemTL).join("")}</ul>` : `<p class="muted small">Nada lançado ainda.</p>`}</section>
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
      toast({ feedback: `Feedback de ${nome} concluído ✓`, duvida: `Resposta repassada a ${nome} ✓`, acompanhamento: `Consulta de ${nome} realizada ✓` }[t.tipo],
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
      case "recebidaFicha": fecharModal(); S.tab = "laminas"; S.aberto = { id, foco: true }; S.entrar = true; render(true); break;
      case "trocarPac": { const pk = el.closest(".picker"), f = pk.closest("form"); pk.outerHTML = picker(""); f.querySelector(".pick-q").focus(); const s = f.querySelector("[name=pacote_id]"); if (s) s.innerHTML = opcoesPacote(""); break; }
      case "pickRecente": escolherPac(el.closest(".picker"), id); break;
      case "quando": { const i = el.closest("form").querySelector("[name=data_ref]"); i.value = toLocalInput(Date.now() + (+el.dataset.h) * H); break; }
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
    const nx = f.querySelector("input:not([type=hidden]):not([readonly]),textarea"); if (nx && matchMedia("(min-width: 641px)").matches) nx.focus();
  }

  document.addEventListener("input", e => {
    const el = e.target;
    if (el.id === "busca") { S.busca = el.value; S.focoBusca = true; render(true); return; }
    if (el.id === "palQ") { S.palSel = 0; pintarPaleta(el.value); return; }
    if (el.dataset.rascunho) { S.rascunho[el.dataset.rascunho] = el.value; return; }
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
