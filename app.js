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

  let toastT;
  function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 2600); }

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

  /* ================= renderização ================= */
  function render() {
    document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === S.tab));
    const v = $("#view");
    const f = { hoje: vHoje, feedback: vFeedback, duvidas: vDuvidas, acomp: vAcomp, pacotes: vPacotes, pacientes: vPacientes, importar: vImportar }[S.tab];
    v.innerHTML = f();
    if (S.tab === "pacientes") { const i = $("#busca"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  }

  const head = (titulo, sub, botoes = "") => `<div class="head"><div><h2>${titulo}</h2>${sub ? `<p>${sub}</p>` : ""}</div><div class="toolbar">${botoes}</div></div>`;

  function itemTarefa(t, extraActs = "") {
    const p = pac(t.paciente_id);
    const wa = waLink(p.telefone);
    const rotulo = { feedback: "💬 Feedback", duvida: "❓ Dúvida", acompanhamento: "📅 Acompanhamento" }[t.tipo];
    const st = {
      aguardando_dra: `<span class="badge marca">aguardando Dra.</span>`,
      respondida: `<span class="badge ok">Dra. respondeu · repassar</span>`,
      agendada: `<span class="badge ok">consulta ${fmtDH(t.data_consulta)}</span>`,
      concluida: `<span class="badge ok">concluída ${fmtData(t.concluida_em)}</span>`
    }[t.status] || "";
    const refTxt = t.tipo === "acompanhamento" ? "lâmina recebida " + fmtData(t.data_ref) : (t.tipo === "duvida" ? "perguntou " : "atendida ") + fmtDH(t.data_ref);
    return `<li class="item ${t.status !== "concluida" && t.status !== "agendada" && atrasada(t) ? "late" : ""}">
      <div>
        <div class="who" data-action="ficha" data-id="${t.paciente_id}">${esc(p.nome)}</div>
        <div class="meta"><span>${rotulo}</span><span>${refTxt}</span>${t.status !== "concluida" && t.status !== "agendada" ? prazoBadge(t) : ""}${st}</div>
      </div>
      <div class="acts">${wa ? `<a class="btn sm" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ""}${extraActs}</div>
      ${t.descricao ? `<div class="desc">${esc(t.descricao)}</div>` : ""}
      ${t.resposta ? `<div class="resp"><b>Resposta da Dra.:</b> ${esc(t.resposta)}</div>` : ""}
    </li>`;
  }
  const lista = (arr, fnActs, vazio) => arr.length ? `<ul class="list">${arr.map(t => itemTarefa(t, fnActs(t))).join("")}</ul>` : `<p class="empty">${vazio}</p>`;
  const reabrir = t => `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">Reabrir</button>`;
  const concluidasDe = tipo => S.tarefas.filter(t => t.tipo === tipo && t.status === "concluida").sort((a, b) => new Date(b.concluida_em) - new Date(a.concluida_em)).slice(0, 30);
  const blocoConcluidas = (tipo) => `<section class="block"><h3>Concluídas <button class="btn sm ghost" data-action="toggleConcl">${S.verConcluidas ? "ocultar" : "mostrar últimas 30"}</button></h3>
    ${S.verConcluidas ? lista(concluidasDe(tipo), reabrir, "Nada concluído ainda.") : ""}</section>`;

  function acoesTarefa(t) {
    if (t.tipo === "feedback") return `<button class="btn sm ok" data-action="concluir" data-id="${t.id}">✓ Feedback dado</button>`;
    if (t.tipo === "duvida") return t.status === "aguardando_dra"
      ? `<button class="btn sm primary" data-action="responder" data-id="${t.id}">Responder (Dra.)</button>`
      : `<button class="btn sm ok" data-action="concluir" data-id="${t.id}">✓ Repassado à paciente</button>`;
    if (t.tipo === "acompanhamento") return t.status === "agendada"
      ? `<button class="btn sm" data-action="agendar" data-id="${t.id}">Remarcar</button><button class="btn sm ok" data-action="concluir" data-id="${t.id}">✓ Consulta realizada</button>`
      : `<button class="btn sm primary" data-action="agendar" data-id="${t.id}">Agendar consulta</button>`;
    return "";
  }

  function vHoje() {
    const fb = abertas("feedback"), dv = abertas("duvida"), ac = abertas("acompanhamento");
    const dvDra = dv.filter(t => t.status === "aguardando_dra"), dvRep = dv.filter(t => t.status === "respondida");
    const acAg = ac.filter(t => t.status !== "agendada");
    const comSaldo = S.pacientes.filter(p => saldoPaciente(p.id) > 0);
    const totalSaldo = comSaldo.reduce((s, p) => s + saldoPaciente(p.id), 0);
    const pend = [...fb, ...dvDra, ...dvRep, ...acAg];
    const late = pend.filter(atrasada).sort(porPrazo);
    const prox = pend.filter(t => !atrasada(t) && t.prazo && new Date(t.prazo) - Date.now() < D).sort(porPrazo);
    const semRec = S.laminas.filter(l => !l.recebida_em);
    const hojeStr = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
    const kpi = (tab, n, l, s, cls = "") => `<div class="kpi" data-action="tab" data-tab="${tab}"><div class="n">${n}</div><div class="l">${l}</div><div class="s ${cls}">${s}</div></div>`;
    const hr = new Date().getHours();
    return head(`${hr < 12 ? "Bom dia" : hr < 18 ? "Boa tarde" : "Boa noite"}, equipe ✨`, hojeStr.charAt(0).toUpperCase() + hojeStr.slice(1), `<button class="btn primary" data-action="novo" data-tipo="menu">+ Lançar</button>`) +
      `<div class="kpis">
        ${kpi("feedback", fb.length, "Feedbacks pendentes", fb.filter(atrasada).length ? fb.filter(atrasada).length + " atrasado(s)" : "nenhum atrasado", fb.filter(atrasada).length ? "atraso" : "muted")}
        ${kpi("duvidas", dvDra.length, "Dúvidas aguardando a Dra.", dvRep.length ? dvRep.length + " respondida(s) para repassar" : "nada para repassar", "muted")}
        ${kpi("acomp", acAg.length, "Consultas a agendar", acAg.filter(atrasada).length ? acAg.filter(atrasada).length + " fora do prazo" : "dentro do prazo", acAg.filter(atrasada).length ? "atraso" : "muted")}
        ${kpi("pacotes", totalSaldo, "Lâminas a enviar (pacotes)", comSaldo.length + " paciente(s) com saldo", "muted")}
      </div>
      <section class="block"><h3>🔴 Atrasados <span class="muted small">${late.length}</span></h3>${lista(late, acoesTarefa, "Nada atrasado. 🎉")}</section>
      <section class="block"><h3>🟡 Vencem nas próximas 24h <span class="muted small">${prox.length}</span></h3>${lista(prox, acoesTarefa, "Nada vencendo nas próximas 24h.")}</section>
      ${semRec.length ? `<section class="block"><h3>📦 Lâminas enviadas, aguardando recebimento <span class="muted small">${semRec.length}</span></h3>${tabelaLaminas(semRec)}</section>` : ""}`;
  }

  function vFeedback() {
    const fb = abertas("feedback").sort(porPrazo);
    return head("💬 Feedback 72h", `Prazo de ${CFG.prazoFeedbackHoras}h a partir do atendimento. Atrasados primeiro.`, `<button class="btn primary" data-action="novo" data-tipo="feedback">+ Novo feedback</button>`) +
      `<section class="block"><h3>Pendentes <span class="muted small">${fb.length}</span></h3>${lista(fb, acoesTarefa, "Nenhum feedback pendente.")}</section>` + blocoConcluidas("feedback");
  }

  function vDuvidas() {
    const dv = abertas("duvida");
    const a = dv.filter(t => t.status === "aguardando_dra").sort(porPrazo), r = dv.filter(t => t.status === "respondida").sort(porPrazo);
    return head("❓ Dúvidas para a Dra.", "A equipe lança a dúvida, a Dra. responde aqui, a equipe repassa à paciente.", `<button class="btn primary" data-action="novo" data-tipo="duvida">+ Nova dúvida</button>`) +
      `<section class="block"><h3>Aguardando a Dra. <span class="muted small">${a.length}</span></h3>${lista(a, acoesTarefa, "Nenhuma dúvida esperando a Dra.")}</section>
       <section class="block"><h3>Respondidas, repassar à paciente <span class="muted small">${r.length}</span></h3>${lista(r, acoesTarefa, "Nada para repassar.")}</section>` + blocoConcluidas("duvida");
  }

  function vAcomp() {
    const ac = abertas("acompanhamento");
    const a = ac.filter(t => t.status !== "agendada").sort(porPrazo), g = ac.filter(t => t.status === "agendada").sort((x, y) => new Date(x.data_consulta) - new Date(y.data_consulta));
    return head("📅 Acompanhamento", `Pacientes que receberam a lâmina e precisam agendar consulta (prazo ${CFG.prazoAgendarDias} dias).`, `<button class="btn primary" data-action="novo" data-tipo="acompanhamento">+ Novo acompanhamento</button>`) +
      `<section class="block"><h3>A agendar <span class="muted small">${a.length}</span></h3>${lista(a, acoesTarefa, "Ninguém esperando agendamento.")}</section>
       <section class="block"><h3>Agendadas <span class="muted small">${g.length}</span></h3>${lista(g, acoesTarefa, "Nenhuma consulta agendada.")}</section>` + blocoConcluidas("acompanhamento");
  }

  function tabelaLaminas(arr) {
    return `<div class="tbl-wrap"><table><thead><tr><th>Paciente</th><th>Enviada</th><th class="hide-sm">Rastreio</th><th>Pacote</th><th></th></tr></thead><tbody>
      ${arr.sort((a, b) => (a.enviada_em || "").localeCompare(b.enviada_em || "")).map(l => `<tr>
        <td><span class="who" data-action="ficha" data-id="${l.paciente_id}" style="cursor:pointer">${esc(pac(l.paciente_id).nome)}</span></td>
        <td>${fmtData(l.enviada_em)}</td><td class="hide-sm">${esc(l.rastreio || "")}</td>
        <td>${l.pacote_id ? esc((S.pacotes.find(k => k.id === l.pacote_id) || {}).descricao || "pacote") : "avulsa"}</td>
        <td class="num">${l.recebida_em ? `<span class="badge ok">recebida ${fmtData(l.recebida_em)}</span>` : `<button class="btn sm primary" data-action="receber" data-id="${l.id}">Recebida</button>`}</td>
      </tr>`).join("")}</tbody></table></div>`;
  }

  function vPacotes() {
    const ids = [...new Set(S.pacotes.map(k => k.paciente_id))];
    const linhas = ids.map(id => {
      const ks = pacotesDe(id), comp = ks.reduce((s, k) => s + k.qtd_laminas, 0), env = ks.reduce((s, k) => s + enviadas(k.id), 0);
      return { id, nome: pac(id).nome, n: ks.length, comp, env, saldo: comp - env, ult: ks.at(-1)?.data_compra };
    }).sort((a, b) => (b.saldo > 0) - (a.saldo > 0) || norm(a.nome).localeCompare(norm(b.nome)));
    const semRec = S.laminas.filter(l => !l.recebida_em);
    return head("🔬 Pacotes de lâminas", "Cada compra é um pacote. O saldo desconta a cada envio de lâmina.",
      `<button class="btn" data-action="novo" data-tipo="lamina">+ Envio de lâmina</button><button class="btn primary" data-action="novo" data-tipo="pacote">+ Novo pacote</button>`) +
      `<section class="block"><h3>Saldo por paciente</h3>${linhas.length ? `<div class="tbl-wrap"><table><thead><tr><th>Paciente</th><th class="num">Pacotes</th><th class="num">Lâminas</th><th class="num">Enviadas</th><th class="num">Saldo</th><th class="hide-sm">Última compra</th></tr></thead><tbody>
        ${linhas.map(r => `<tr class="click" data-action="ficha" data-id="${r.id}"><td>${esc(r.nome)}</td><td class="num">${r.n}</td><td class="num">${r.comp}</td><td class="num">${r.env}</td>
          <td class="num">${r.saldo > 0 ? `<span class="badge marca">${r.saldo} a enviar</span>` : `<span class="badge ok">usado</span>`}</td><td class="hide-sm">${fmtData(r.ult)}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="empty">Nenhum pacote lançado ainda.</p>`}</section>
      <section class="block"><h3>📦 Aguardando recebimento <span class="muted small">${semRec.length}</span></h3>${semRec.length ? tabelaLaminas(semRec) : `<p class="empty">Nenhuma lâmina em trânsito.</p>`}</section>`;
  }

  function filtrarPacientes(q, lim = 200) {
    const n = norm(q), d = so(q);
    if (!n) return S.pacientes.slice(0, lim);
    return S.pacientes.filter(p => norm(p.nome).includes(n) || (d.length >= 3 && so(p.cpf).includes(d)) || (d.length >= 4 && so(p.telefone).includes(d))).slice(0, lim);
  }

  function vPacientes() {
    const arr = filtrarPacientes(S.busca);
    return head("👤 Pacientes", `${S.pacientes.length} cadastrada(s). Busque por nome, CPF ou telefone.`, `<button class="btn primary" data-action="novo" data-tipo="paciente">+ Nova paciente</button>`) +
      `<div class="toolbar"><input type="search" id="busca" placeholder="Buscar paciente..." value="${esc(S.busca)}" /></div>
      ${arr.length ? `<div class="tbl-wrap"><table><thead><tr><th>Nome</th><th>CPF</th><th class="hide-sm">Telefone</th><th class="num">Pendências</th></tr></thead><tbody>
      ${arr.map(p => { const pend = S.tarefas.filter(t => t.paciente_id === p.id && t.status !== "concluida").length, sl = saldoPaciente(p.id);
        return `<tr class="click" data-action="ficha" data-id="${p.id}"><td>${esc(p.nome)}</td><td>${fmtCPF(p.cpf)}</td><td class="hide-sm">${fmtTel(p.telefone)}</td>
        <td class="num">${pend ? `<span class="badge alerta">${pend}</span>` : ""} ${sl ? `<span class="badge marca">${sl} lâm.</span>` : ""}</td></tr>`; }).join("")}
      </tbody></table></div>${arr.length === 200 ? `<p class="muted small">Mostrando as primeiras 200. Refine a busca.</p>` : ""}` : `<p class="empty">Nenhuma paciente encontrada.</p>`}`;
  }

  /* ================= importação (CSV / Excel do DS) ================= */
  function vImportar() {
    const I = S.imp;
    let h = head("⬆️ Importar do sistema DS", "Exporte a lista de pacientes do DS em Excel ou CSV e envie aqui. Só nome, CPF e (se tiver) telefone e e-mail entram.") +
      `<div class="drop"><div>📄 Arquivo .csv, .xlsx ou .xls</div><input type="file" id="arquivo" accept=".csv,.txt,.xlsx,.xls" /><p class="muted small">Pacientes que já existem (mesmo CPF) são atualizadas, sem duplicar.</p></div>`;
    if (!I) return h;
    const opt = sel => `<option value="-1">(não importar)</option>` + I.headers.map((c, i) => `<option value="${i}" ${sel === i ? "selected" : ""}>${esc(c || "coluna " + (i + 1))}</option>`).join("");
    const r = analisarImport();
    h += `<section class="block"><h3>1. Confira as colunas <span class="muted small">${esc(I.arquivo)} · ${I.rows.length} linha(s)</span></h3>
      <div class="map">
        <label>Nome completo<select data-map="nome">${opt(I.map.nome)}</select></label>
        <label>CPF<select data-map="cpf">${opt(I.map.cpf)}</select></label>
        <label>Celular / WhatsApp<select data-map="telefone">${opt(I.map.telefone)}</select></label>
        <label>Telefone (se não tiver celular)<select data-map="telefone2">${opt(I.map.telefone2)}</select></label>
        <label>E-mail<select data-map="email">${opt(I.map.email)}</select></label>
      </div></section>
      <section class="block"><h3>2. Resultado</h3>
      <div class="stats"><span class="badge ok">${r.novas.length} nova(s)</span><span class="badge marca">${r.atualizar.length} já cadastrada(s), atualizar</span>
        ${r.semCpf ? `<span class="badge">${r.semCpf} sem CPF (entram, reconhecidas por nome + celular)</span>` : ""}
        ${r.cpfInv.length ? `<span class="badge alerta">${r.cpfInv.length} com CPF de dígito inválido (entram, confira)</span>` : ""}
        ${r.dup ? `<span class="badge">${r.dup} repetida(s) no arquivo (juntadas)</span>` : ""}</div>
      <div class="tbl-wrap"><table><thead><tr><th>Nome</th><th>CPF</th><th class="hide-sm">Telefone</th><th>Situação</th></tr></thead><tbody>
        ${r.preview.map(x => `<tr><td>${esc(x.nome)}</td><td>${fmtCPF(x.cpf)}</td><td class="hide-sm">${fmtTel(x.telefone)}</td><td>${x.sit}</td></tr>`).join("")}
      </tbody></table></div>${r.total > r.preview.length ? `<p class="muted small">Prévia das primeiras ${r.preview.length} de ${r.total}.</p>` : ""}
      <div class="form-acts"><button class="btn" data-action="impCancelar">Cancelar</button>
      <button class="btn primary" data-action="impConfirmar" ${r.novas.length + r.atualizar.length ? "" : "disabled"}>Importar ${r.novas.length + r.atualizar.length} paciente(s)</button></div></section>`;
    return h;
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

  /* ================= modais e formulários ================= */
  function abrirModal(html, wide) { const c = $("#modalCard"); c.className = "modal-card" + (wide ? " wide" : ""); c.innerHTML = html; $("#modal").classList.remove("hidden"); const f = c.querySelector("input:not([type=hidden]):not([type=checkbox]),textarea,select"); if (f && !wide) f.focus(); }
  function fecharModal() { $("#modal").classList.add("hidden"); $("#modalCard").innerHTML = ""; }

  const picker = (pid) => {
    const p = pid ? pac(pid) : null;
    return `<div class="picker"><label>Paciente<input type="text" class="pick-q" placeholder="Digite nome ou CPF" value="${p ? esc(p.nome) : ""}" autocomplete="off" ${p ? "readonly" : ""}/></label>
      <input type="hidden" name="paciente_id" value="${pid || ""}" /><div class="opts hidden"></div>
      <div class="sel">${p ? "CPF " + fmtCPF(p.cpf) : ""}</div></div>`;
  };
  const form = (titulo, tipo, corpo, extra = "") => `<h2>${titulo}</h2><form class="form" data-form="${tipo}" ${extra}>${corpo}
    <div class="form-acts"><button type="button" class="btn" data-action="fechar">Cancelar</button><button class="btn primary" type="submit">Salvar</button></div></form>`;

  function modalNovo(tipo, pid, extraId) {
    const agora = toLocalInput(new Date()), hoje = toDateInput(new Date());
    if (tipo === "menu") return abrirModal(`<h2>O que vamos lançar?</h2><div class="quick">
      <button class="btn" data-action="novo" data-tipo="feedback">💬 Feedback 72h</button>
      <button class="btn" data-action="novo" data-tipo="duvida">❓ Dúvida para a Dra.</button>
      <button class="btn" data-action="novo" data-tipo="acompanhamento">📅 Acompanhamento</button>
      <button class="btn" data-action="novo" data-tipo="pacote">🔬 Pacote de lâminas</button>
      <button class="btn" data-action="novo" data-tipo="lamina">📦 Envio de lâmina</button>
      <button class="btn" data-action="novo" data-tipo="paciente">👤 Nova paciente</button></div>
      <div class="form-acts"><button class="btn" data-action="fechar">Fechar</button></div>`);
    const M = {
      feedback: () => form("💬 Novo feedback (72h)", "feedback", `${picker(pid)}
        <label>Data e hora do atendimento<input type="datetime-local" name="data_ref" value="${agora}" required /></label>
        <p class="hint">O prazo de ${CFG.prazoFeedbackHoras}h é calculado a partir daqui.</p>
        <label>O que foi feito<input name="descricao" placeholder="Ex.: consulta online, retorno, resultado de exame" /></label>`),
      duvida: () => form("❓ Dúvida para a Dra.", "duvida", `${picker(pid)}
        <label>Dúvida da paciente<textarea name="descricao" required placeholder="Escreva a dúvida como a paciente perguntou"></textarea></label>
        <label>Quando perguntou<input type="datetime-local" name="data_ref" value="${agora}" required /></label>`),
      acompanhamento: () => form("📅 Novo acompanhamento", "acompanhamento", `${picker(pid)}
        <label>Lâmina recebida em<input type="date" name="data_ref" value="${hoje}" required /></label>
        <p class="hint">Prazo para agendar: ${CFG.prazoAgendarDias} dias depois do recebimento.</p>
        <label>Observação<input name="descricao" value="Agendar consulta após recebimento da lâmina" /></label>`),
      pacote: () => form("🔬 Novo pacote de lâminas", "pacote", `${picker(pid)}
        <div class="row2"><label>Quantos pacotes comprou<input type="number" name="n" min="1" value="1" required /></label>
        <label>Lâminas em cada pacote<input type="number" name="qtd_laminas" min="1" value="${CFG.laminasPorPacote}" required /></label></div>
        <label>Data da compra<input type="date" name="data_compra" value="${hoje}" required /></label>
        <label>Observação<input name="obs" placeholder="Ex.: pago via Pix, NF emitida" /></label>`),
      lamina: () => form("📦 Envio de lâmina", "lamina", `${picker(pid)}
        <label>Descontar de<select name="pacote_id">${opcoesPacote(pid)}</select></label>
        <div class="row2"><label>Enviada em<input type="date" name="enviada_em" value="${hoje}" required /></label>
        <label>Código de rastreio<input name="rastreio" placeholder="Opcional" /></label></div>
        <label>Observação<input name="obs" /></label>`),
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
    return form(p.id ? "Editar paciente" : "👤 Nova paciente", "paciente", `<input type="hidden" name="id" value="${p.id || ""}" />
      <label>Nome completo<input name="nome" required value="${esc(p.nome || "")}" /></label>
      <div class="row2"><label>CPF<input name="cpf" inputmode="numeric" value="${fmtCPF(p.cpf)}" placeholder="000.000.000-00" /></label>
      <label>Telefone / WhatsApp<input name="telefone" inputmode="tel" value="${esc(fmtTel(p.telefone))}" /></label></div>
      <label>E-mail<input type="email" name="email" value="${esc(p.email || "")}" /></label>
      <label>Observações<textarea name="obs">${esc(p.obs || "")}</textarea></label>`);
  }

  function modalFicha(id) {
    const p = pac(id); const wa = waLink(p.telefone);
    const ks = pacotesDe(id), ls = S.laminas.filter(l => l.paciente_id === id), ts = S.tarefas.filter(t => t.paciente_id === id).sort((a, b) => new Date(b.data_ref) - new Date(a.data_ref));
    const comp = ks.reduce((s, k) => s + k.qtd_laminas, 0), env = ks.reduce((s, k) => s + enviadas(k.id), 0);
    abrirModal(`<div class="ficha-top"><div><h2>${esc(p.nome)}</h2>
        <div class="meta muted small">CPF ${fmtCPF(p.cpf) || "não informado"}${p.telefone ? " · " + fmtTel(p.telefone) : ""}${p.email ? " · " + esc(p.email) : ""}</div>
        ${p.obs ? `<p class="small">${esc(p.obs)}</p>` : ""}</div>
        <div class="acts">${wa ? `<a class="btn sm" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ""}<button class="btn sm" data-action="editarPac" data-id="${id}">Editar</button><button class="btn sm ghost" data-action="fechar">✕</button></div></div>
      <div class="quick">
        <button class="btn sm" data-action="novo" data-tipo="feedback" data-pid="${id}">+ Feedback</button>
        <button class="btn sm" data-action="novo" data-tipo="duvida" data-pid="${id}">+ Dúvida</button>
        <button class="btn sm" data-action="novo" data-tipo="acompanhamento" data-pid="${id}">+ Acompanhamento</button>
        <button class="btn sm" data-action="novo" data-tipo="pacote" data-pid="${id}">+ Pacote</button>
        <button class="btn sm" data-action="novo" data-tipo="lamina" data-pid="${id}">+ Envio de lâmina</button></div>
      <section class="block"><h3>🔬 Pacotes <span class="saldo muted">${ks.length ? `${comp} lâmina(s) · ${env} enviada(s) · saldo <b>${comp - env}</b>` : ""}</span></h3>
        ${ks.length ? `<div class="tbl-wrap"><table><thead><tr><th>Pacote</th><th>Compra</th><th class="num">Lâminas</th><th class="num">Saldo</th><th></th></tr></thead><tbody>
          ${ks.map(k => `<tr><td>${esc(k.descricao || "Pacote")}${k.obs ? `<div class="muted small">${esc(k.obs)}</div>` : ""}</td><td>${fmtData(k.data_compra)}</td><td class="num">${k.qtd_laminas}</td><td class="num">${saldoPacote(k)}</td>
          <td class="num"><button class="btn sm ghost danger" data-action="excluir" data-tab="pacotes" data-id="${k.id}" data-pid="${id}" title="Excluir pacote">✕</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="empty">Sem pacotes.</p>`}
        ${ls.length ? `<h3 style="margin-top:14px">Lâminas enviadas</h3>${tabelaLaminas(ls)}` : ""}</section>
      <section class="block"><h3>Histórico</h3>${ts.length ? `<ul class="list">${ts.map(t => itemTarefa(t, (t.status === "concluida" ? reabrir(t) : acoesTarefa(t)) + `<button class="btn sm ghost danger" data-action="excluir" data-tab="tarefas" data-id="${t.id}" data-pid="${id}" title="Excluir">✕</button>`)).join("")}</ul>` : `<p class="empty">Nada lançado ainda.</p>`}</section>
      <div class="form-acts"><button class="btn sm ghost danger" data-action="excluir" data-tab="pacientes" data-id="${id}">Excluir paciente</button></div>`, true);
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

  /* ================= eventos ================= */
  document.addEventListener("click", async e => {
    const el = e.target.closest("[data-action]");
    if (e.target.id === "modal") return fecharModal();
    const opt = e.target.closest(".picker .opt");
    if (opt) {
      const pk = opt.closest(".picker"), p = pac(opt.dataset.id);
      pk.querySelector("[name=paciente_id]").value = p.id; pk.querySelector(".pick-q").value = p.nome;
      pk.querySelector(".sel").textContent = "CPF " + (fmtCPF(p.cpf) || "não informado");
      pk.querySelector(".opts").classList.add("hidden");
      const sel = pk.closest("form").querySelector("[name=pacote_id]"); if (sel) sel.innerHTML = opcoesPacote(p.id);
      return;
    }
    if (!el) return;
    const { action: a, id, tipo, pid, tab } = el.dataset;
    const t = id && S.tarefas.find(x => x.id === id);
    const dentroFicha = el.closest(".modal-card.wide");
    const fichaId = dentroFicha && dentroFicha.querySelector("[data-action=editarPac]")?.dataset.id;
    const marcarVolta = () => { const f = $("#modalCard form"); if (f && fichaId) f.dataset.voltar = fichaId; };
    switch (a) {
      case "tab": S.tab = el.dataset.tab; render(); break;
      case "sair": await DB.sair(); location.reload(); break;
      case "recarregar": await acao(async () => { }, "Dados atualizados"); break;
      case "fechar": fecharModal(); break;
      case "ficha": modalFicha(id); break;
      case "editarPac": abrirModal(formPaciente(pac(id))); break;
      case "novo": modalNovo(tipo, pid || ""); if (pid) $("#modalCard form").dataset.voltar = pid; break;
      case "toggleConcl": S.verConcluidas = !S.verConcluidas; render(); break;
      case "concluir": await acao(async () => { await DB.alterar("tarefas", id, { status: "concluida", concluida_em: nowISO() }); if (fichaId) modalFicha(fichaId); }, "✓ Concluído"); break;
      case "reabrir": await acao(async () => {
        const st = t.tipo === "duvida" ? (t.resposta ? "respondida" : "aguardando_dra") : (t.tipo === "acompanhamento" && t.data_consulta ? "agendada" : "aberta");
        await DB.alterar("tarefas", id, { status: st, concluida_em: null }); if (fichaId) modalFicha(fichaId);
      }, "Reaberto"); break;
      case "responder":
        abrirModal(form("Resposta da Dra.", "responder", `<input type="hidden" name="id" value="${id}" />
          <p><b>${esc(pac(t.paciente_id).nome)}</b> perguntou:</p><div class="resp" style="background:var(--lavanda);padding:10px;border-radius:6px">${esc(t.descricao)}</div>
          <label>Resposta<textarea name="resposta" required>${esc(t.resposta || "")}</textarea></label>`)); marcarVolta(); break;
      case "agendar":
        abrirModal(form("Agendar consulta", "agendar", `<input type="hidden" name="id" value="${id}" /><p><b>${esc(pac(t.paciente_id).nome)}</b></p>
          <label>Data e hora da consulta<input type="datetime-local" name="data_consulta" required value="${t.data_consulta ? toLocalInput(t.data_consulta) : ""}" /></label>`)); marcarVolta(); break;
      case "receber": {
        const l = S.laminas.find(x => x.id === id);
        abrirModal(form("Lâmina recebida", "receber", `<input type="hidden" name="id" value="${id}" /><p><b>${esc(pac(l.paciente_id).nome)}</b> · enviada em ${fmtData(l.enviada_em)}</p>
          <label>Recebida em<input type="date" name="recebida_em" value="${toDateInput(new Date())}" required /></label>
          <label class="check"><input type="checkbox" name="criar" checked /> Criar acompanhamento para agendar consulta (${CFG.prazoAgendarDias} dias)</label>`)); marcarVolta(); break;
      }
      case "excluir": {
        const nomes = { pacientes: "esta paciente e TODO o histórico dela", pacotes: "este pacote", tarefas: "este lançamento" };
        // confirmação dentro da página (o 1º clique arma, o 2º exclui)
        if (el.dataset.armado !== "1") { el.dataset.armado = "1"; el.dataset.txt = el.textContent; el.textContent = "Confirmar exclusão?"; el.classList.add("btn-armado"); toast(`Clique de novo para excluir ${nomes[tab]}`); setTimeout(() => { if (el.isConnected) { el.dataset.armado = ""; el.textContent = el.dataset.txt; el.classList.remove("btn-armado"); } }, 4000); return; }
        await acao(async () => { await DB.excluir(tab, id); if (tab === "pacientes") fecharModal(); else if (pid) modalFicha(pid); }, "Excluído"); break;
      }
      case "impCancelar": S.imp = null; render(); break;
      case "impConfirmar": el.disabled = true; el.textContent = "Importando..."; await confirmarImport(); break;
    }
  });

  document.addEventListener("input", e => {
    if (e.target.id === "busca") { S.busca = e.target.value; render(); return; }
    if (e.target.classList.contains("pick-q")) {
      const pk = e.target.closest(".picker"), box = pk.querySelector(".opts");
      pk.querySelector("[name=paciente_id]").value = ""; pk.querySelector(".sel").textContent = "";
      const arr = e.target.value.trim().length >= 2 ? filtrarPacientes(e.target.value, 8) : [];
      box.innerHTML = arr.map(p => `<div class="opt" data-id="${p.id}">${esc(p.nome)}<small>${fmtCPF(p.cpf)}</small></div>`).join("") ||
        (e.target.value.trim().length >= 2 ? `<div class="opt muted" style="cursor:default">Não encontrei. Cadastre em Pacientes.</div>` : "");
      box.classList.toggle("hidden", !box.innerHTML);
    }
  });

  document.addEventListener("change", async e => {
    if (e.target.id === "arquivo" && e.target.files[0]) {
      try { await lerArquivo(e.target.files[0]); render(); } catch (err) { console.error(err); toast("⚠️ Não consegui ler o arquivo: " + err.message); }
    }
    if (e.target.dataset.map) { S.imp.map[e.target.dataset.map] = +e.target.value; render(); }
  });

  document.addEventListener("submit", async e => {
    e.preventDefault();
    if (e.target.id === "loginForm") {
      const fd = new FormData(e.target); $("#loginErro").textContent = "";
      try { const u = await DB.entrar(fd.get("email"), fd.get("senha")); await iniciar(u); } catch (err) { $("#loginErro").textContent = err.message; }
      return;
    }
    const f = e.target.closest("form[data-form]");
    if (f) { const b = f.querySelector("[type=submit]"); b.disabled = true; await salvar(f.dataset.form, new FormData(f), f); b.disabled = false; }
  });

  document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").classList.contains("hidden")) fecharModal(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("#app").classList.contains("hidden") && $("#modal").classList.contains("hidden")) acao(async () => { }); });
  $("#tabs").addEventListener("click", e => { const b = e.target.closest("button[data-tab]"); if (b) { S.tab = b.dataset.tab; render(); } });

  /* ================= início ================= */
  async function iniciar(user) {
    $("#login").classList.add("hidden"); $("#app").classList.remove("hidden");
    $("#usuario").textContent = user; $("#marca").textContent = CFG.nome;
    $("#demoBanner").classList.toggle("hidden", MODO !== "demo");
    if (MODO === "artefato") $("[data-action=sair]").classList.add("hidden");
    $("#view").innerHTML = `<p class="empty">Carregando...</p>`;
    if (MODO === "artefato") {
      // dados chegam ao vivo; quando alguém da equipe lança algo, a tela atualiza sozinha
      let pronto = false, t;
      const lento = setTimeout(() => { if (!pronto) $("#view").innerHTML = `<p class="empty">Os dados estão demorando para chegar. Confira a internet; a tela atualiza sozinha.</p>`; }, 10e3);
      DB.assinar((ok) => {
        if (!ok) return;
        if (!pronto) { pronto = true; clearTimeout(lento); }
        clearTimeout(t); t = setTimeout(async () => { await carregar(); if (S.tab !== "importar" || !S.imp) render(); }, 60);
      }, e => { clearTimeout(lento); $("#view").innerHTML = `<p class="erro">Não foi possível acessar os dados (${esc(e && e.code || "erro")}). Peça acesso de Colaborador a quem compartilhou esta página.</p>`; });
    } else {
      try { await carregar(); render(); } catch (e) { $("#view").innerHTML = `<p class="erro">Erro ao carregar: ${esc(e.message)}</p>`; }
    }
    setInterval(() => { if ($("#modal").classList.contains("hidden") && S.tab !== "importar" && S.tab !== "pacientes") render(); }, 60e3); // atualiza contagem de horas
  }
  (async () => {
    if (CFG.supabaseUrl && CFG.supabaseAnonKey) { MODO = "supabase"; DB = supaDB(); }
    else if (window.claude && typeof window.claude.use === "function") {
      $("#app").classList.remove("hidden"); $("#view").innerHTML = `<p class="empty">Conectando...</p>`;
      const [db, userNs] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
      if (db) {
        MODO = "artefato"; DB = artDB(db, userNs);
        const me = userNs ? await userNs.me() : null;
        return iniciar((me && me.name) || "");
      }
      $("#view").innerHTML = `<div class="head"><div><h2>Sem acesso aos dados</h2><p>Entre na sua conta Claude e peça a quem compartilhou esta página acesso de <b>Colaborador</b>.</p></div></div>`;
      return;
    } else { MODO = "demo"; DB = demoDB(); $("#loginForm [name=email]").value = "demo@consultorio"; $("#loginForm [name=senha]").value = "demo"; }
    const u = await DB.sessao();
    if (u) iniciar(u); else $("#login").classList.remove("hidden");
  })();
})();
