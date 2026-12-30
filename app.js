/* Acompanhamento de Pacientes · Dra. Lívia
   Front-end estático. Dados no Supabase (ou em modo demonstração no navegador). */
(() => {
  const CFG = Object.assign({
    nome: "Dra. Lívia", supabaseUrl: "", supabaseAnonKey: "",
    prazoFeedbackHoras: 72, prazoDuvidaHoras: 72, prazoAgendarDias: 7, laminasPorPacote: 3,
    agendaSemana: { 1: "Online", 2: "Tijuca", 3: "Barra", 4: "Botafogo", 5: "Niterói (1x por mês)" },
    livance: [{ local: "Barra", dia: 3 }, { local: "Botafogo", dia: 4 }], livanceReservaDia: 1,
    freteModo: "atalho", freteUrl: "https://web.superfrete.com/", freteCepDestino: "22020970", fretePacote: { peso: 0.3, altura: 2, largura: 11, comprimento: 16 }
  }, window.CONSULTORIO || {});
  // Modo: "supabase" (config preenchida), "artefato" (página do Claude, banco compartilhado) ou "demo"
  let MODO = "demo";
  const H = 3600e3, D = 24 * H;
  const TABELAS = ["pacientes", "pacotes", "laminas", "tarefas", "importacoes", "rotina", "demandas", "agenda", "notas", "ponto", "ponto_config"];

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
  const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  // nome "arrumado" para a nota: Primeira Maiúscula, "da/de/do/das/dos/e" minúsculos e, palavra por palavra,
  // os acentos de qualquer uma das versões (ex.: nota "jessica lacerda" + cadastro "JÉSSICA Lacerda" → "Jéssica Lacerda")
  const nomeBonito = (...vs) => {
    const listas = vs.map(v => String(v || "").trim().split(/\s+/).filter(Boolean)), base = listas[listas.length - 1] || [];
    const acentos = w => (w.normalize("NFD").match(/[̀-ͯ]/g) || []).length;
    return base.map(w => {
      let m = w; for (const l of listas) for (const x of l) if (norm(x) === norm(w) && acentos(x) > acentos(m)) m = x;
      const b = m.toLowerCase(); return /^(da|de|do|das|dos|e|di|du)$/.test(norm(b)) ? b : b.charAt(0).toUpperCase() + b.slice(1);
    }).join(" ");
  };
  const primeiroNome = n => String(n || "").trim().split(/\s+/)[0] || "";
  // O número nunca aparece na tela (LGPD): só um botão que abre o WhatsApp da paciente
  const temTel = p => !!so(p && p.telefone);
  const waBtn = (p, txt = "") => temTel(p) ? `<a class="wa-chip" href="${waTexto(p.telefone, txt)}" target="_blank" rel="noopener" aria-label="Abrir o WhatsApp de ${esc(primeiroNome(p.nome))}">${ic("wa", "xs")}WhatsApp</a>` : `<span class="sem-tel">sem WhatsApp</span>`;
  const waTag = p => temTel(p) ? `<span class="wa-tag">${ic("wa", "xs")}WhatsApp</span>` : `<span class="sem-tel">sem WhatsApp</span>`;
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

  const PERFIS = { livia: "livia@consultorio-livia.app", equipe: "equipe@consultorio-livia.app", contador: "contador@consultorio-livia.app" };
  const LOGIN_DIAS = 10;
  const nomeDe = u => (u.user_metadata && u.user_metadata.nome) || (String(u.email).startsWith("livia") ? "Dra. Lívia" : String(u.email).startsWith("contador") ? "Contador" : "Equipe");
  function supaDB() {
    const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
    const ck = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
    const mat = () => sb.storage.from("materiais"); // PDFs privados: só Dra. e Equipe (com login)
    return {
      materiais: {
        async listar() { return (ck(await mat().list("", { limit: 100, sortBy: { column: "name", order: "asc" } })) || []).filter(f => f.id); },
        async url(n) { return ck(await mat().createSignedUrl(n, 600)).signedUrl; },
        async baixar(n) { return ck(await mat().download(n)); },
        async subir(n, f) { return ck(await mat().upload(n, f, { upsert: true, contentType: "application/pdf" })); },
        async excluir(n) { return ck(await mat().remove([n])); }
      },
      // Login por perfil (Dra. Lívia ou Equipe) com senha; a sessão vale 10 dias neste aparelho
      async sessao() {
        const { data } = await sb.auth.getSession(); if (!data.session) return null;
        let t = 0; try { t = +localStorage.getItem("livia_login_em") || 0; } catch (e) { }
        if (!t || Date.now() - t > LOGIN_DIAS * D) { await this.sair(); return null; }
        return nomeDe(data.session.user);
      },
      async entrar(perfil, senha) {
        const email = PERFIS[perfil]; if (!email) throw new Error("Toque em Dra. Lívia, Equipe ou Contador.");
        const { data, error } = await sb.auth.signInWithPassword({ email, password: senha });
        if (error) throw new Error(/invalid/i.test(error.message) ? "Senha incorreta. Tente de novo." : "Não foi possível entrar. Confira a internet.");
        try { localStorage.setItem("livia_login_em", String(Date.now())); localStorage.setItem("livia_perfil", perfil); localStorage.setItem("livia_visao", perfil === "livia" ? "dra" : perfil === "contador" ? "contador" : "equipe"); } catch (e) { }
        return nomeDe(data.user);
      },
      async sair() { try { localStorage.removeItem("livia_login_em"); } catch (e) { } await sb.auth.signOut(); },
      // cada perfil troca a própria senha; a senha nova não passa por mais ninguém
      // "Esqueci a senha" com o autenticador (função "senha" do Supabase)
      async senhaFn(dados) {
        const { data, error } = await sb.functions.invoke("senha", { body: dados });
        if (error) { let m = error.message; try { const j = await error.context.json(); m = j.erro || m; } catch (e) { } throw new Error(m); }
        if (data && data.erro) throw new Error(data.erro);
        return data;
      },
      async precisaTrocar() { const { data } = await sb.auth.getUser(); return !!(data && data.user && data.user.user_metadata && data.user.user_metadata.trocar_senha); },
      async trocarSenha(nova) { const { error } = await sb.auth.updateUser({ password: nova, data: { trocar_senha: false } }); if (error) throw new Error(/weak|short|length|least/i.test(error.message) ? "Senha fraca: use pelo menos 10 caracteres, com letras e números." : /same/i.test(error.message) ? "A senha nova precisa ser diferente da atual." : error.message); },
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
      },
      // exclui muitas pacientes de uma vez (desfazer uma importação); retornos, consultas e pacotes delas vão junto
      async excluirPacientes(ids, progresso) {
        for (let i = 0; i < ids.length; i += 200) {
          ck(await sb.from("pacientes").delete().in("id", ids.slice(i, i + 200)));
          if (progresso) progresso(Math.min(ids.length, i + 200), ids.length);
        }
      },
      // Cotação na SuperFrete pela função "frete" do Supabase (o token fica guardado lá, não no site)
      // "Atualizar com a planilha": função "planilha" do Supabase lê a planilha de NF do Google e compara com o app
      async planilha(dados) {
        const { data, error } = await sb.functions.invoke("planilha", { body: dados });
        if (error) { let m = error.message; try { const j = await error.context.json(); m = j.erro || m; } catch (e) { } throw new Error(m); }
        if (data && data.erro) throw new Error(data.erro);
        return data;
      },
      async frete(dados) {
        const { data, error } = await sb.functions.invoke("frete", { body: dados });
        if (error) { let m = error.message; try { const j = await error.context.json(); m = j.erro || m; } catch (e) { } throw new Error(m); }
        if (data && data.erro) throw new Error(data.erro);
        return data.opcoes || [];
      },
      // Ao vivo: quando alguém da equipe muda algo, avisa este aparelho (o cadastro de pacientes não entra, por ser grande)
      aoVivo(cb) {
        let t; const avisa = () => { clearTimeout(t); t = setTimeout(cb, 500); };
        const ch = sb.channel("consultorio-ao-vivo");
        ["tarefas", "pacotes", "laminas", "importacoes", "rotina", "demandas", "notas", "ponto", "ponto_config"].forEach(tab => ch.on("postgres_changes", { event: "*", schema: "public", table: tab }, avisa));
        ch.subscribe();
      }
    };
  }

  function demoDB() {
    const KEY = "livia_acomp_demo_v2";
    let mem;
    const load = () => { if (mem) return mem; try { mem = JSON.parse(localStorage.getItem(KEY)); } catch (e) { } if (!mem) mem = {}; TABELAS.forEach(t => { mem[t] = mem[t] || []; }); return mem; };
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
      },
      async excluirPacientes(ids) {
        const db = load(), fora = new Set(ids);
        db.pacientes = db.pacientes.filter(p => !fora.has(p.id));
        for (const t of ["pacotes", "laminas", "tarefas"]) db[t] = db[t].filter(x => !fora.has(x.paciente_id));
        save();
      }
    };
  }

  /* Banco compartilhado da página do Claude (capability "db").
     Pacientes ficam agrupadas em 16 documentos (cabe o cadastro todo do DS);
     pacotes, lâminas e tarefas são um documento cada. */
  function artDB(db, userNs) {
    const cache = { pacientes: new Map(), pacotes: new Map(), laminas: new Map(), tarefas: new Map(), importacoes: new Map(), rotina: new Map(), demandas: new Map(), agenda: new Map(), notas: new Map() };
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
        ["pacotes", "laminas", "tarefas", "importacoes", "rotina", "demandas", "agenda", "notas"].forEach(t => db.collection(t).onSnapshot(snap => {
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
      },
      async excluirPacientes(ids, progresso) {
        const fora = new Set(ids), tocados = new Set();
        for (const t of ["pacotes", "laminas", "tarefas"]) for (const r of [...cache[t].values()]) if (fora.has(r.paciente_id)) { cache[t].delete(r.id); await apagarDoc(t, r.id); }
        for (const id of ids) { const b = bucketOf(id), m = buckets.get(b); if (m) { delete m[id]; tocados.add(b); } cache.pacientes.delete(id); }
        let i = 0;
        for (const b of tocados) { const m = buckets.get(b) || {}; await serial("pacientes/" + b, () => tentar(() => db.doc("pacientes/" + b).set({ rows: { ...m } }))); i++; if (progresso) progresso(Math.round(ids.length * i / tocados.size), ids.length); }
      }
    };
  }

  /* ================= estado ================= */
  const S = { pacientes: [], pacotes: [], laminas: [], tarefas: [], importacoes: [], rotina: [], demandas: [], agenda: [], notas: [], tab: "hoje", busca: "", verConcluidas: false, imp: null };
  const pac = id => S.pacientes.find(p => p.id === id) || { nome: "(paciente removida)" };
  const abertas = tipo => S.tarefas.filter(t => t.tipo === tipo && t.status !== "concluida");
  const porPrazo = (a, b) => new Date(a.prazo || 8.64e15) - new Date(b.prazo || 8.64e15);
  // lâminas usadas do pacote: usos avulsos (laminas) + consultas em que a lâmina chegou pelo pacote
  const enviadas = pacoteId => S.laminas.filter(l => l.pacote_id === pacoteId).length + S.tarefas.filter(t => t.pacote_id === pacoteId).length;
  const saldoPacote = pk => pk.qtd_laminas - enviadas(pk.id);
  const pacotesDe = pid => S.pacotes.filter(k => k.paciente_id === pid).sort((a, b) => (a.data_compra || "").localeCompare(b.data_compra || ""));
  const saldoPaciente = pid => pacotesDe(pid).reduce((s, k) => s + Math.max(0, saldoPacote(k)), 0);

  // aviso de versão nova: o app instalado no celular às vezes guarda a versão antiga
  const VERSAO = ((document.querySelector('script[src*="app.js?v="]') || {}).src || "").split("v=")[1] || "";
  async function checarVersao() {
    if (!VERSAO || $("#novaVersao")) return;
    try { const t = await (await fetch("index.html?_=" + Date.now(), { cache: "no-store" })).text(); const v = (t.match(/app\.js\?v=([0-9a-z]+)/) || [])[1];
      if (v && v !== VERSAO) { const b = document.createElement("button"); b.id = "novaVersao"; b.className = "nova-versao"; b.innerHTML = `${ic("reabrir", "sm")}Versão nova do app · toque para atualizar`; b.onclick = () => location.reload(); document.body.appendChild(b); }
    } catch (e) { }
  }
  setInterval(checarVersao, 5 * 60e3); document.addEventListener("visibilitychange", () => { if (!document.hidden) checarVersao(); }); setTimeout(checarVersao, 8000);
  async function carregar() {
    const res = await Promise.all(TABELAS.map(t => DB.todos(t)));
    TABELAS.forEach((t, i) => S[t] = res[i]);
    S.pacientes.sort((a, b) => norm(a.nome).localeCompare(norm(b.nome)));
    if (!S.syncNF) { S.syncNF = true; sincronizarNF().catch(e => console.warn(e)); }
  }
  // pedidos de nota pendentes pegam CPF, e-mail e endereço da ficha da paciente (só o que estiver vazio)
  async function sincronizarNF() {
    if (ehContador() || S.espiar || !S.notas) return;
    const ks = ["cpf", "email", "nascimento", "telefone", "cep", "rua", "numero", "complemento", "bairro", "cidade", "uf"];
    let n = 0;
    for (const nt of S.notas.filter(x => x.status !== "emitida")) {
      let p = nt.paciente_id && S.pacientes.find(x => x.id === nt.paciente_id);
      if (!p) { const c = S.pacientes.filter(x => norm(x.nome) === norm(nt.nome)); if (c.length === 1) p = c[0]; }
      if (!p) continue;
      const patch = nt.paciente_id ? {} : { paciente_id: p.id };
      ks.forEach(k => { if (!nt[k] && p[k]) patch[k] = p[k]; });
      if (Object.keys(patch).length) { Object.assign(nt, await DB.alterar("notas", nt.id, patch) || patch); n++; }
    }
    if (n) render(true);
  }
  async function acao(fn, ok) {
    try { await fn(); await carregar(); render(); if (ok) toast(ok); }
    catch (e) { console.error(e); toast("⚠️ " + e.message); }
  }


  // Chave de reconhecimento: nome + final do celular. Também guarda CPF, endereço e o resto da linha do DS na ficha.
  const CAD = ["cpf", "nascimento", "cep", "rua", "numero", "complemento", "bairro", "cidade", "uf"];
  function dadosCad(I, row) {
    const m = I.nf || {}, get = k => { const v = m[k] >= 0 ? String(row[m[k]] ?? "").trim() : ""; return /^[-–.\s]*$/.test(v) ? "" : v; };
    const d = { cpf: so(get("cpf")), cep: so(get("cep")), rua: get("rua"), numero: get("numero"), complemento: get("complemento"), bairro: get("bairro"), cidade: get("cidade"), uf: get("uf").toUpperCase().slice(0, 2) };
    if (d.rua && !d.numero) { const mm = d.rua.match(/^(.*?),\s*(\d+[a-zA-Z]?)\b\s*[-,]?\s*(.*)$/); if (mm) { d.rua = mm[1]; d.numero = mm[2]; if (mm[3] && !d.complemento) d.complemento = mm[3]; } }
    if (d.cpf.length !== 11) d.cpf = ""; if (d.cep.length !== 8) d.cep = "";
    // o resto das colunas do DS, do jeito que vieram (só as preenchidas)
    const usados = new Set([...Object.values(I.map), ...Object.values(m)].filter(i => i >= 0)), ds = {};
    I.headers.forEach((h, i) => { if (!h || usados.has(i)) return; const v = String(row[i] ?? "").trim(); if (v && !/^[-–.\s]*$/.test(v)) ds[h] = v; });
    d.ds = Object.keys(ds).length ? ds : null;
    const kn = Object.keys(ds).find(h => /nasc/i.test(h)); d.nascimento = kn ? dataNasc(ds[kn]) : "";
    return d;
  }
  const fimTel = t => so(t).slice(-8);
  // "21/07/2001" → "2001-07-21" (01/01/2000 é o "sem data" do DS)
  function dataNasc(v) { const m = String(v || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (!m) return /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "";
    const r = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; return r === "2000-01-01" || +m[3] < 1900 ? "" : r; }
  function analisarImport() {
    const I = S.imp, m = I.map;
    const get = (row, k) => { const v = m[k] >= 0 ? String(row[m[k]] ?? "").trim() : ""; return /^[-–.\s]*$/.test(v) ? "" : v; };
    const porNome = new Map();
    S.pacientes.forEach(p => { const k = norm(p.nome); porNome.set(k, [...(porNome.get(k) || []), p]); });
    // A base do DS vem sempre inteira: quem já existe é atualizada por cima, nunca duplicada.
    // Pelo nome; se houver homônimas, o final do celular desempata.
    const acharExistente = x => {
      const cands = porNome.get(norm(x.nome)) || [];
      if (cands.length <= 1) return cands[0];
      const cad = o => o && o.ds && o.ds["Data cadastro"];
      return cands.find(p => x.telefone && p.telefone && fimTel(p.telefone) === fimTel(x.telefone)) || cands.find(p => !p.telefone && !x.telefone) ||
        (cad(x) && cands.find(p => cad(p) === cad(x))) || // trocou de celular no DS: mesmo cadastro (mesma data de cadastro)
        porCPF(x);
    };
    // mesmo CPF e mesmo primeiro nome = a mesma pessoa (cadastro repetido no DS)
    const cpfOk = c => so(c).length === 11 && !/^(\d)\1+$/.test(so(c)), pn = n => norm(n).split(" ")[0];
    const porCPF = x => cpfOk(x.cpf) && S.pacientes.find(p => so(p.cpf) === so(x.cpf) && pn(p.nome) === pn(x.nome));
    // cadastros que a equipe já juntou: a linha antiga do DS (mesmo nome, outro celular) não volta
    const mescla = new Map(); S.pacientes.forEach(p => (p.mesclados || []).forEach(t => { if (t && t !== fimTel(p.telefone)) mescla.set(norm(p.nome) + "|" + t, p); }));
    const ult = x => { const v = x.ds && x.ds["Última Atividade"]; const m = v && v.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + m[2] + m[1] : ""; };
    const vistos = new Map(); let dup = 0;
    for (const row of I.rows) {
      const nome = get(row, "nome").replace(/\s+/g, " "); if (!nome) continue;
      let x = { nome, telefone: so(get(row, "telefone")) || so(get(row, "telefone2")), email: get(row, "email").toLowerCase(), ...dadosCad(I, row) };
      if (mescla.has(norm(nome) + "|" + fimTel(x.telefone))) { dup++; continue; }
      let k = norm(nome) + "|" + fimTel(x.telefone);
      if (!vistos.has(k) && cpfOk(x.cpf)) { const kc = [...vistos.keys()].find(q => { const y = vistos.get(q); return so(y.cpf) === so(x.cpf) && pn(y.nome) === pn(x.nome); });
        if (kc) { const y = vistos.get(kc), nomeLongo = x.nome.length > y.nome.length ? x.nome : y.nome; // fica a linha com atividade mais recente; os dados da outra completam
          if (ult(x) > ult(y)) { vistos.delete(kc); vistos.set(k, x); x = y; } else k = kc;
          vistos.get(k).nome = nomeLongo; } }
      if (vistos.has(k)) { const y = vistos.get(k); y.telefone ||= x.telefone; y.email ||= x.email; CAD.forEach(c => { y[c] ||= x[c]; }); y.ds ||= x.ds; dup++; continue; }
      vistos.set(k, x);
    }
    const novas = [], atualizar = [];
    const usados = new Set(); // cada paciente existente só pode ser atualizada por uma linha do arquivo
    for (const x of vistos.values()) { const ex = acharExistente(x); if (ex && !usados.has(ex.id)) { usados.add(ex.id); x.ex = ex; atualizar.push(x); } else novas.push(x); }
    const all = [...vistos.values()];
    // Quem não está mais na planilha do DS sai do app (a planilha nova substitui a anterior).
    // Sem registros: sai. Com registros e o mesmo celular na planilha: os registros passam para esse cadastro.
    // Com registros e sem par: fica (não se perde histórico). Planilha parcial (< 90% da base): ninguém sai.
    const sairam = S.pacientes.filter(p => !usados.has(p.id) && (p.importacao_id || p.ds));
    const doDS = S.pacientes.filter(p => p.importacao_id || p.ds).length, completa = all.length >= doDS * 0.9;
    const hist = id => ["tarefas", "pacotes", "laminas", "notas", "agenda"].reduce((n, t) => n + (S[t] || []).filter(r => r.paciente_id === id).length, 0);
    const sair = [], juntar = [], ficam = [];
    if (completa) for (const p of sairam) {
      if (!hist(p.id)) { sair.push(p); continue; }
      const par = (p.telefone && all.find(x => x.ex && x.telefone && fimTel(x.telefone) === fimTel(p.telefone))) || all.find(x => x.ex && norm(x.nome) === norm(p.nome)) || (cpfOk(p.cpf) && all.find(x => x.ex && so(x.ex.cpf) === so(p.cpf) && pn(x.ex.nome) === pn(p.nome)));
      if (par) juntar.push({ de: p, para: par.ex }); else ficam.push(p);
    }
    const preview = all.slice(0, 15).map(x => ({ ...x, sit: x.ex ? `<span class="badge marca">atualizar</span>` : `<span class="badge ok">nova</span>` }));
    return { novas, atualizar, dup, preview, total: all.length, sair, juntar, ficam, completa, sobram: sairam.length };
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
      map: { nome: find(/^nome completo$/, /nome|paciente/), telefone: tel >= 0 ? tel : fixo, telefone2: tel >= 0 ? fixo : -1, email: find(/^e-?mail$/, /e-?mail/) },
      // só para completar pedidos de nota fiscal pendentes (não vai para o cadastro de pacientes)
      nf: { cpf: find(/^cpf$/, /cpf/), cep: find(/^cep$/, /cep/), rua: find(/^(logradouro|endereco|rua)$/, /logradouro|endereco|^rua/, /recebe|cobranca|comercial|trabalho|numero|complemento|bairro|cidade|estado/), numero: find(/^(numero|n|no|nro)$/, /^numero/), complemento: find(/^complemento$/, /complemento/), bairro: find(/^bairro$/, /bairro/), cidade: find(/^(cidade|municipio)$/, /cidade|municipio/), uf: find(/^(uf|estado)$/, /^uf$|^estado$/) }
    };
  }

  // Completa CPF e endereço dos pedidos de nota pendentes com os dados do DS (só o que estiver faltando).
  async function completarNotasDS() {
    const I = S.imp, m = I.nf || {}; if (!(m.cpf >= 0 || m.cep >= 0 || m.rua >= 0)) return 0;
    const porNome = new Map();
    for (const row of I.rows) {
      const nome = norm(String(row[I.map.nome] ?? "")); if (!nome) continue;
      const d = dadosCad(I, row);
      if (d.cpf || d.cep || d.rua || d.nascimento) porNome.set(nome, d);
    }
    let n = 0;
    for (const nt of (S.notas || []).filter(x => x.status !== "emitida")) {
      const pac = nt.paciente_id && S.pacientes.find(p => p.id === nt.paciente_id);
      const d = porNome.get(norm(pac ? pac.nome : nt.nome)) || porNome.get(norm(nt.nome)); if (!d) continue;
      const patch = {}; for (const k of CAD) if (!nt[k] && d[k]) patch[k] = d[k];
      if (Object.keys(patch).length) { await DB.alterar("notas", nt.id, patch); n++; }
    }
    return n;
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
    const btn = $("[data-action=impConfirmar]");
    await acao(async () => {
      // registra a importação (data, arquivo, quantidades) para o histórico e para poder desfazê-la
      const [imp] = await DB.inserir("importacoes", [{ arquivo: S.imp.arquivo, em: nowISO(), por: S.eu || null, novas: r.novas.length, atualizadas: r.atualizar.length, total: r.total }]);
      const rows = [...r.novas, ...r.atualizar].map(x => {
        const ex = x.ex || {};
        const cad = {}; CAD.forEach(c => { cad[c] = x[c] || ex[c] || null; });
        return { id: ex.id || uid(), nome: x.nome, telefone: x.telefone || ex.telefone || null, email: x.email || ex.email || null, ...cad, ds: x.ds || ex.ds || null, importacao_id: ex.id ? (ex.importacao_id || null) : imp.id };
      });
      await DB.upsertPacientes(rows, (f, t) => { if (btn) btn.textContent = `Importando ${f} de ${t}...`; });
      for (const { de, para } of r.juntar) for (const t of ["tarefas", "pacotes", "laminas", "notas", "agenda"])
        for (const reg of (S[t] || []).filter(x => x.paciente_id === de.id)) await DB.alterar(t, reg.id, { paciente_id: para.id });
      const fora = [...r.sair, ...r.juntar.map(j => j.de)].map(p => p.id);
      if (fora.length) { if (btn) btn.textContent = "Tirando quem saiu do DS..."; await DB.excluirPacientes(fora); }
      S.impSairam = fora.length;
      S.nfCompletadas = await completarNotasDS(); S.syncNF = false;
      S.imp = null; S.tab = "pacientes";
    }, `✓ Importação concluída · ${r.novas.length.toLocaleString("pt-BR")} ${r.novas.length === 1 ? "nova" : "novas"}${r.atualizar.length ? ` e ${r.atualizar.length.toLocaleString("pt-BR")} ${r.atualizar.length === 1 ? "atualizada" : "atualizadas"}` : ""}`);
    const nsai = S.impSairam; S.impSairam = 0;
    if (nsai) setTimeout(() => toast(`${nsai} ${plural(nsai, "paciente que não está", "pacientes que não estão")} mais no DS ${plural(nsai, "saiu", "saíram")} do app`), 1200);
    const nfc = S.nfCompletadas; S.nfCompletadas = 0;
    if (nfc) setTimeout(() => toast(`🧾 ${nfc} ${nfc === 1 ? "nota fiscal completada" : "notas fiscais completadas"} com CPF e endereço do DS`), 2300);
  }
  // Desfaz uma importação: tira as pacientes que entraram nela (e os registros delas) e apaga o registro
  async function excluirImportacao(id) {
    const ids = S.pacientes.filter(p => p.importacao_id === id).map(p => p.id);
    await acao(async () => {
      if (ids.length) await DB.excluirPacientes(ids, (f, t) => toast(`Excluindo ${f.toLocaleString("pt-BR")} de ${t.toLocaleString("pt-BR")}...`));
      await DB.excluir("importacoes", id);
    }, `✓ Importação excluída · ${ids.length.toLocaleString("pt-BR")} ${ids.length === 1 ? "paciente removida" : "pacientes removidas"}`);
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
        // depois de cadastrar, oferece a mensagem de "recebemos sua dúvida" para a paciente
        return acao(async () => { await DB.inserir("tarefas", [{ paciente_id: pid, tipo, status: "aguardando_dra", descricao: v.descricao, data_ref: agora.toISOString(), prazo: new Date(agora.getTime() + CFG.prazoDuvidaHoras * H).toISOString() }]); fim(); setTimeout(() => avisarDuvidaRecebida(pid), 350); }, "✓ Dúvida cadastrada · a Dra. foi avisada");
      case "pagou": {
        if (abertas("acompanhamento").some(t => t.paciente_id === pid && etapa(t) === "aguardando")) { toast("Essa paciente já está aguardando a lâmina."); return; }
        const d = new Date(v.pago_em + "T12:00").toISOString();
        return ins("tarefas", [{ paciente_id: pid, tipo: "acompanhamento", status: "aberta", pagamento: "pago", pago_em: d, lamina_em: null, data_ref: d, prazo: null, descricao: v.descricao || "" }], `✓ Consulta paga · aguardando a lâmina`);
      }
      case "chegou": {
        if (!souDra()) { toast("Só a Dra. Lívia pode informar que a lâmina chegou."); return; }
        const lam = v.lamina_em || toDateInput(agora);
        const prazoAg = new Date(new Date(lam + "T12:00").getTime() + CFG.prazoAgendarDias * D).toISOString();
        const tId = v.vincular || "";
        const t0 = tId && S.tarefas.find(t => t.id === tId);
        const pacPid = t0 ? t0.paciente_id : pid;
        const k = v.usar_pacote ? pacoteLivre(pacPid) : null;
        const nome = primeiroNome(pac(pacPid).nome);
        const quem = MODO === "supabase" ? (/l[ií]via/i.test(S.eu || "") ? "dra" : "equipe") : (ehDra() ? "dra" : "equipe");
        const info = { lamina_info_em: agora.toISOString(), lamina_info_por: quem };
        // depois de registrar, o aviso oferece "Desfazer" (volta para Aguardando lâmina)
        const comDesfazer = async (fazer, texto, desfazer) => {
          try { await fazer(); fim(); await carregar(); render(); } catch (e) { console.error(e); toast("⚠️ " + e.message); return; }
          toast(texto, () => acao(desfazer, `↩ Desfeito · ${nome} voltou para Aguardando lâmina`));
        };
        if (t0) {
          const antes = { lamina_em: t0.lamina_em ?? null, prazo: t0.prazo ?? null, pacote_id: t0.pacote_id ?? null, lamina_info_em: t0.lamina_info_em ?? null, lamina_info_por: t0.lamina_info_por ?? null };
          antes.pagamento = t0.pagamento ?? null; antes.status = t0.status; antes.so_lamina = !!t0.so_lamina; antes.concluida_em = t0.concluida_em ?? null;
          if (v.pagamento === "acomp") return comDesfazer(() => DB.alterar("tarefas", tId, { lamina_em: lam, prazo: null, pacote_id: k ? k.id : (t0.pacote_id || null), status: "concluida", so_lamina: true, concluida_em: agora.toISOString(), ...info }),
            `✓ Lâmina de ${nome} registrada · dentro do acompanhamento, não precisa agendar`, () => DB.alterar("tarefas", tId, antes));
          const pg0 = v.pagamento && v.pagamento !== "pago" ? v.pagamento : null;
          return comDesfazer(() => DB.alterar("tarefas", tId, { lamina_em: lam, prazo: pg0 ? null : prazoAg, pacote_id: k ? k.id : (t0.pacote_id || null), ...(pg0 ? { pagamento: pg0 } : {}), ...(pg0 === "pendente_complemento" ? { valor_pago: v.valor_pago != null && v.valor_pago !== "" ? +v.valor_pago : null } : {}), ...info }),
            pg0 ? `✓ Lâmina de ${nome} registrada · ${PAG[pg0].toLowerCase()} (foi para Pagamentos)` : `✓ Lâmina de ${nome} ligada à consulta paga${t0.pago_em ? " em " + fmtData(t0.pago_em).slice(0, 5) : ""} · foi para Agendar`,
            () => DB.alterar("tarefas", tId, antes));
        }
        const pg = v.pagamento || "pago";
        let novoId = null;
        // pagou a consulta e a lâmina chegou: vai direto para Agendar
        if (pg === "agendar") return comDesfazer(async () => { const lamD = new Date(lam + "T12:00").toISOString(); const [novo] = await DB.inserir("tarefas", [{ paciente_id: pid, tipo: "acompanhamento", status: "aberta", so_lamina: false, pagamento: "pago", pago_em: lamD, lamina_em: lam, ...info, pacote_id: k ? k.id : null, data_ref: lamD, prazo: prazoAg, descricao: v.descricao || "" }]); novoId = novo && novo.id; },
          `✓ Lâmina de ${nome} registrada · está pago, foi para Agendar`, () => novoId ? DB.excluir("tarefas", novoId) : null);
        return comDesfazer(async () => { const [novo] = await DB.inserir("tarefas", [{ paciente_id: pid, tipo: "acompanhamento", status: pg === "pago" ? "concluida" : "aberta", concluida_em: pg === "pago" ? agora.toISOString() : null, so_lamina: pg === "pago", pagamento: pg, ...(pg === "pendente_complemento" ? { valor_pago: v.valor_pago != null && v.valor_pago !== "" ? +v.valor_pago : null } : {}), pago_em: pg === "pago" ? agora.toISOString() : null, lamina_em: lam, ...info, pacote_id: k ? k.id : null, data_ref: new Date(lam + "T12:00").toISOString(), prazo: null, descricao: v.descricao || "" }]); novoId = novo && novo.id; },
          pg === "pago" ? `✓ Lâmina de ${nome} registrada · dentro do acompanhamento, não precisa agendar` : `✓ Lâmina de ${nome} registrada · ${PAG[pg].toLowerCase()}`,
          () => novoId ? DB.excluir("tarefas", novoId) : null);
      }
      case "pacote": {
        if (!v.forma) { toast("Toque em Pix ou Cartão."); return; }
        const n = Math.max(1, +v.n || 1), ja = pacotesDe(pid).length;
        const rows = Array.from({ length: n }, (_, i) => ({ paciente_id: pid, data_compra: v.data_compra, qtd_laminas: CFG.laminasPorPacote, forma_pagamento: v.forma, descricao: "Pacote " + (ja + i + 1), obs: v.obs || null }));
        return ins("pacotes", rows, `✓ ${n} pacote${n > 1 ? "s" : ""} · ${n * CFG.laminasPorPacote} lâminas`);
      }
      case "paciente": {
        const row = { nome: v.nome.trim(), telefone: v.telefone === "__manter__" ? (pac(v.id).telefone || null) : so(v.telefone) || null, email: v.email || null, obs: v.obs || null,
          cpf: so(v.cpf) || null, nascimento: v.nascimento || null, cep: so(v.cep) || null, rua: (v.rua || "").trim() || null, numero: (v.numero || "").trim() || null, complemento: (v.complemento || "").trim() || null, bairro: (v.bairro || "").trim() || null, cidade: (v.cidade || "").trim() || null, uf: (v.uf || "").trim().toUpperCase() || null };
        return acao(async () => { if (v.id) await DB.alterar("pacientes", v.id, row); else await DB.inserir("pacientes", [row]); fecharModal(); if (v.id) modalFicha(v.id); }, "✓ Paciente salva");
      }
      case "responder":
        return acao(async () => { await DB.alterar("tarefas", v.id, { resposta: v.resposta, status: "respondida" }); fim(); }, "✓ Resposta salva · a equipe vai repassar");
      case "editar": {
        const t = S.tarefas.find(x => x.id === v.id); if (!t) return;
        const patch = { paciente_id: pid, descricao: v.descricao || "" };
        if (t.tipo === "feedback" || t.tipo === "duvida") {
          let ref = new Date(v.data_ref); if (isNaN(ref) || ref > agora) ref = agora;
          patch.data_ref = ref.toISOString();
          patch.prazo = new Date(ref.getTime() + (t.tipo === "feedback" ? CFG.prazoFeedbackHoras : CFG.prazoDuvidaHoras) * H).toISOString();
        } else {
          if (v.pago_em) { patch.pago_em = new Date(v.pago_em + "T12:00").toISOString(); patch.data_ref = patch.pago_em; }
          if (v.lamina_em) { patch.lamina_em = v.lamina_em; if (etapa(t) === "agendar") patch.prazo = new Date(new Date(v.lamina_em + "T12:00").getTime() + CFG.prazoAgendarDias * D).toISOString(); }
          if (v.pagamento === "acomp") Object.assign(patch, { pagamento: "pago", pago_em: t.pago_em || agora.toISOString(), status: "concluida", so_lamina: true, concluida_em: agora.toISOString(), prazo: null });
          else if (v.pagamento && v.pagamento !== (t.pagamento || "pago")) {
            patch.pagamento = v.pagamento;
            if (v.pagamento === "pago") { patch.pago_em = patch.pago_em || t.pago_em || agora.toISOString(); patch.prazo = new Date(new Date((v.lamina_em || laminaEm(t)) + "T12:00").getTime() + CFG.prazoAgendarDias * D).toISOString(); }
            else patch.prazo = null;
          }
          if (v.pagamento === "pendente_complemento" && v.valor_pago != null && v.valor_pago !== "") patch.valor_pago = +v.valor_pago;
        }
        return acao(async () => { await DB.alterar("tarefas", v.id, patch); fim(); }, "✓ Alterações salvas");
      }
      case "agendar":
        return acao(async () => { await DB.alterar("tarefas", v.id, { data_consulta: new Date(v.data_consulta).toISOString(), status: "agendada" }); fim(); }, "✓ Consulta agendada");
    }
  }

  /* ================= interface ================= */
  const ICONS = {
    nf: '<path d="M7 3.5h7.5L19 8v12.5H7z"/><path d="M14.5 3.5V8H19M10 12h6M10 15.5h6"/>',
    graf: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
    baixar: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M4.5 19.5h15"/>',
    lista: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="m3.5 6 1.3 1.3L7.3 4.8M3.5 12l1.3 1.3 2.5-2.5M3.5 18l1.3 1.3 2.5-2.5"/>',
    home: '<path d="M3.5 10.2 12 3.5l8.5 6.7V20a1 1 0 0 1-1 1h-5v-6h-5v6h-5a1 1 0 0 1-1-1Z"/>',
    ret: '<path d="M20.5 12a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.2-4.2A8.5 8.5 0 1 1 20.5 12Z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    lam: '<rect x="2.5" y="8" width="19" height="8" rx="2"/><circle cx="13.5" cy="12" r="1.8"/><path d="M6.5 8v8"/>',
    duv: '<circle cx="12" cy="12" r="8.8"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6"/><path d="M12 17h.01"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.8 20a6.2 6.2 0 0 1 12.4 0"/><path d="M16 4.8a3.4 3.4 0 0 1 0 6.4M18.3 14.4a5.8 5.8 0 0 1 3 5.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.8"/><path d="m20 20-3.9-3.9"/>',
    check: '<path d="m5 12.5 4.4 4.4L19 7.4"/>',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    wa: '<path d="M4 20l1.2-3.8A8.2 8.2 0 1 1 8 19Z"/><path d="M9.3 8.7c.1 3 3 6 6 6.1l1-1.5-1.9-1-1 .9a4.4 4.4 0 0 1-2.4-2.4l.9-1-1-1.9Z"/>',
    upload: '<path d="M12 15.5V4M7.5 8.5 12 4l4.5 4.5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
    clock: '<circle cx="12" cy="12" r="8.8"/><path d="M12 7.5V12l3 2"/>',
    box: '<path d="M3.5 7.6 12 3.5l8.5 4.1v8.8L12 20.5l-8.5-4.1Z"/><path d="M3.5 7.6 12 11.7l8.5-4.1M12 11.7v8.8"/>',
    pag: '<rect x="2.8" y="5.5" width="18.4" height="13" rx="2.8"/><path d="M2.8 10h18.4M6.8 14.8h3.6"/>',
    hour: '<path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 4.6 9 4.6 9 8.5s-9 3.9-9 8.5M16.5 3.5c0 4.6-9 4.6-9 8.5s9 3.9 9 8.5"/>',
    sino: '<path d="M6.2 9.6a5.8 5.8 0 0 1 11.6 0c0 5.6 2.2 7.1 2.2 7.1H4s2.2-1.5 2.2-7.1Z"/><path d="M10.2 20a2 2 0 0 0 3.6 0"/>',
    send: '<path d="M20.5 3.5 10 14"/><path d="m20.5 3.5-6.6 17-3.9-6.5-6.5-3.9Z"/>',
    seta: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
    voltar: '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
    edit: '<path d="M4 20h4.2L19.4 8.8a2.1 2.1 0 0 0-3-3L5 17v3Z"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
    reabrir: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6"/><path d="M4 4v4.6h4.6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    dra: '<circle cx="12" cy="7.5" r="3.5"/><path d="M5 20.5c0-4 3-6.5 7-6.5s7 2.5 7 6.5"/><path d="M15.5 15.5v2.5a1.5 1.5 0 0 0 3 0"/>'
  };
  const ic = (n, c = "") => `<svg class="ic ${c}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;
  const TY = { feedback: "ret", duvida: "duv", aguardando: "lam", pagar: "pag", agendar: "con", agendada: "con", feita: "con", pacote: "pac" };
  const CORES = ["#5E2F5A", "#7448A6", "#2F5FA8", "#1E7F78", "#B2466B", "#8A5A1E", "#4F5F86", "#A0524F", "#3D7A4F"];
  const iniciais = n => { const p = String(n || "?").trim().split(/\s+/).filter(w => /^\p{L}/u.test(w)); if (!p.length) return "?"; return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase(); };
  const corDe = n => { let h = 0; for (const c of String(n)) h = (h * 33 + c.charCodeAt(0)) | 0; return CORES[Math.abs(h) % CORES.length]; };
  // Fotos de perfil (a da Dra. entra quando chegar; até lá, o logo)
  const fotoEu = () => ehDra() ? (CFG.fotoDra || "icones/logo.png") : (CFG.fotoEquipe || "icones/avatar-equipe.svg");
  const av = (nome, cls = "") => `<span class="av ${cls}" style="background:${corDe(nome)}">${esc(iniciais(nome))}</span>`;
  const relTempo = ms => { const a = Math.abs(ms); return a < H ? Math.max(1, Math.round(a / 60e3)) + " min" : a < D ? Math.round(a / H) + "h" : Math.round(a / D) + (Math.round(a / D) === 1 ? " dia" : " dias"); };
  const estado = t => { if (!t.prazo) return "ok"; const d = new Date(t.prazo) - Date.now(); return d < 0 ? "late" : d < D ? "soon" : "ok"; };
  const tagPrazo = t => {
    if (!t.prazo) return "";
    const d = new Date(t.prazo) - Date.now(), e = estado(t);
    return e === "late" ? `<span class="tag late"><span class="p"></span>atrasado ${relTempo(d)}</span>` : e === "soon" ? `<span class="tag soon">vence em ${relTempo(d)}</span>` : `<span class="tag">faltam ${relTempo(d)}</span>`;
  };
  const diaHora = v => { const d = new Date(v); return d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }).replace(".", "") + " às " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); };
  const quandoCurto = v => { const d = new Date(v), hoje = new Date(); const dd = Math.round((new Date(d.toDateString()) - new Date(hoje.toDateString())) / D);
    const h = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); return dd === 0 ? "hoje " + h : dd === -1 ? "ontem " + h : dd === 1 ? "amanhã " + h : fmtDH(v); };
  const plural = (n, um, varios) => n === 1 ? um : varios;
  // celular: abre o app do WhatsApp direto (o texto e os emojis vão inteiros); computador: WhatsApp Web
  const ehCelular = /iphone|ipad|ipod|android/i.test(navigator.userAgent);
  const waTexto = (tel, txt) => { const l = waLink(tel); if (!l) return ""; if (!txt) return l; const n = l.split("/").pop(), t = encodeURIComponent(txt.normalize("NFC"));
    return ehCelular ? `whatsapp://send?phone=${n}&text=${t}` : `https://web.whatsapp.com/send?phone=${n}&text=${t}`; };
  // links whatsapp:// abrem melhor na mesma janela (no app instalado na tela de início, uma janela nova pode não abrir)
  document.addEventListener("click", e => { const a = e.target.closest && e.target.closest('a[href^="whatsapp://"]'); if (a) { e.preventDefault(); location.href = a.getAttribute("href"); } }, true);
  const MSG = Object.assign({
    feedback: "Olá, {nome}! Tudo bem? Aqui é da equipe da Dra. Lívia. Segue o retorno da Dra. sobre o seu acompanhamento:",
    consulta: "Olá, {nome}! Aqui é da equipe da Dra. Lívia. Sua lâmina chegou! 💜 Vamos agendar sua consulta? Qual dia e horário ficam melhores para você?",
    resposta: "Olá, {nome}! A Dra. Lívia respondeu sua dúvida:\n\n{resposta}",
    lamina_recebida: "Olá, {nome}!\n\n*Recebemos sua lâmina.* 💜\n\nA Dra. Lívia vai seguir com a análise e, assim que tiver o resultado, te damos um retorno.",
    duvida_recebida: "{nome}, *cadastrei sua dúvida aqui.*\n\nA Dra. Lívia não consegue dar esse retorno de imediato por conta das demandas de consultas e análises, mas já deixei registrado e, assim que ela conseguir verificar, ela te dá um retorno.\n\n*O prazo é de até 72 horas úteis.* 💜",
    pendente_lamina: "Olá, {nome}!\n\n*Recebemos sua lâmina.*\n\nPara a Dra. seguir com a análise, *falta apenas o pagamento.*\n\nPosso te enviar os dados de pagamento?",
    pendente_consulta: "Olá, {nome}! 💜\n\n*Recebemos sua lâmina.*\n\nComo sua última consulta foi há mais de 2 meses, a Dra. precisa de uma *nova consulta on-line* para fazer a análise.\n\n💠 *Pix:* *R$ 620*\n💳 *Cartão (até 2x):* *R$ 690*\n\nA Dra. sempre abre uma *agenda extraordinária* para as pacientes em acompanhamento, então em breve eu te envio a data e o horário da sua consulta. 😊\n\nPosso te enviar os dados de pagamento?",
    pendente_complemento: "Olá, {nome}! 💜\n\n*Recebemos sua lâmina.*\n\nComo sua última consulta foi há mais de 2 meses, a Dra. precisa de uma *nova consulta on-line* para fazer a análise.\n\nO que você já pagou é *abatido*:\n\n💠 *Pix:* R$ 620 − R$ {abatido} = *R$ {pix}*\n💳 *Cartão (até 2x):* R$ 690 − R$ {pago} = *R$ {cartao}*\n{info}\nA Dra. sempre abre uma *agenda extraordinária* para as pacientes em acompanhamento, então em breve eu te envio a data e o horário da sua consulta. 😊\n\nPosso te enviar os dados de pagamento?",
    complemento_zero: "Olá, {nome}! 💜\n\n*Recebemos sua lâmina.*\n\nComo sua última consulta foi há mais de 2 meses, a Dra. precisa de uma *nova consulta on-line* para fazer a análise.\n\n💠 *Pix:* *R$ 620*\n💳 *Cartão (até 2x):* *R$ 690*\n\nA Dra. sempre abre uma *agenda extraordinária* para as pacientes em acompanhamento, então em breve eu te envio a data e o horário da sua consulta. 😊\n\nPosso te enviar os dados de pagamento?"
  }, CFG.mensagens || {});
  const msg = (k, p, extra = {}) => MSG[k].replace("{nome}", primeiroNome(p.nome)).replace("{resposta}", extra.resposta || "").replace("{pago}", extra.pago || "").replace("{falta}", extra.falta || "").replace("{abatido}", extra.abatido || "").replace("{pix}", extra.pix || "").replace("{cartao}", extra.cartao || "").replace("{info}", extra.info || "");
  // complemento: consulta on-line (620) menos o que ela já pagou na análise (220 ou 250)
  // complemento: valor pago na análise → 250 no Pix, 300 no cartão (vale 250: R$ 50 eram a taxa) ou 220 (kit de 3 = 660)
  // Pix: 620 − valor da análise · Cartão: 690 − o que ela pagou de fato
  const CONSULTA_PIX = 620, CONSULTA_CARTAO = 690, rs2 = n => n.toLocaleString("pt-BR", { minimumFractionDigits: 2 });
  const VP = { 250: "R$ 250 no Pix", 300: "R$ 300 no cartão", 220: "R$ 220 · kit de 3", 0: "não pagou nada" };
  const temVP = t => t.valor_pago != null && t.valor_pago !== "" && VP[+t.valor_pago] != null;
  // motivo da nova consulta: mais de 2 meses (padrão) ou paciente em manutenção com lâmina alterada
  const MOTIVO_2M = "Como sua última consulta foi há mais de 2 meses, a Dra. precisa de uma *nova consulta on-line* para fazer a análise.";
  const MOTIVO_MAN = "Como você está em *manutenção* e sua lâmina veio com *alteração*, a Dra. precisa de uma *nova consulta on-line* para avaliar e ajustar o seu tratamento.";
  const comMotivo = (t, tx) => t.motivo_consulta === "manutencao" ? tx.replace(MOTIVO_2M, MOTIVO_MAN) : tx;
  const msgPag = (t, p) => comMotivo(t, msgPag0(t, p));
  const msgPag0 = (t, p) => { const pg = temVP(t) ? +t.valor_pago : 250, base = pg === 300 ? 250 : pg;
    if (t.pagamento === "pendente_complemento" && pg === 0) return MSG.complemento_zero.replace("{nome}", primeiroNome(p.nome));
    const info = pg === 300 ? "\n_No Pix abatemos R$ 250, o valor da análise. Os R$ 50 a mais foram a taxa do cartão._\n"
      : pg === 220 ? "\n_Seu kit de 3 análises (R$ 660) sai R$ 220 cada._\n" : "";
    return msg(t.pagamento, p, { pago: pg, abatido: base, pix: CONSULTA_PIX - base, cartao: CONSULTA_CARTAO - pg, info }); };
  const vpCampo = (cur = null, rot = "Quanto ela já pagou na análise? <i>(opcional)</i>") => `<div class="vp-campo"><span class="rot">${rot}</span><div class="pills vp-pills">${[250, 300, 220, 0].map(x => `<label class="pill"><input type="radio" name="valor_pago" value="${x}" ${cur != null && cur !== "" && +cur === x ? "checked" : ""}/><span>${{ 250: "250 Pix", 300: "300 cartão", 220: "220 kit 3", 0: "Não pagou" }[x]}</span></label>`).join("")}</div><small class="vp-hint">220 = kit de 3 análises (R$ 660). Se ninguém marcar, a equipe escolhe na hora de cobrar.</small></div>`;
  // Cobrar o complemento: sempre mostra o valor pago (escolhe aqui se a Dra. não informou) e a mensagem pronta
  function modalComplemento(id) {
    const t = S.tarefas.find(x => x.id === id); if (!t) return; const p = pac(t.paciente_id);
    const comp = t.pagamento === "pendente_complemento";
    const pinta = () => { const tx = msgPag(t, p), ok = !comp || temVP(t);
      $("#compPrev").innerHTML = ok ? esc(tx).replace(/\*([^*\n]+)\*/g, "<b>$1</b>").replace(/(^|\s)_([^_\n]+)_/g, "$1<i>$2</i>") : "Escolha acima quanto ela já pagou.";
      const a = $("#compEnviar"); a.classList.toggle("desab", !ok); a.href = ok ? waTexto(p.telefone, tx) : "#"; };
    abrirModal(`<div class="sh-b"><div class="form">
      <p class="expl" style="margin:0"><b>${esc(p.nome)}</b> · ${comp ? "falta complementar a nova consulta." : "falta pagar a nova consulta."}</p>
      ${comp ? vpCampo(t.valor_pago, temVP(t) ? "Ela já pagou na análise (a Dra. informou)" : "Quanto ela já pagou na análise?") : ""}
      <div class="campo"><span class="rot">Por que precisa de nova consulta?</span><div class="pills vp-pills mot-pills">${[["2meses", "Mais de 2 meses"], ["manutencao", "Manutenção · lâmina alterada"]].map(([v, l]) => `<label class="pill"><input type="radio" name="motivo_consulta" value="${v}" ${(t.motivo_consulta || "2meses") === v ? "checked" : ""}/><span>${l}</span></label>`).join("")}</div></div>
      <div class="campo"><span class="rot">Mensagem</span><div class="comp-prev" id="compPrev"></div></div>
      <a class="btn wa comp-env" id="compEnviar" target="_blank" rel="noopener">${ic("wa", "sm")}Enviar no WhatsApp</a></div></div>`, "sheet", comp ? "Cobrar complemento" : "Cobrar nova consulta");
    $("#modalCard .vp-hint")?.remove();
    $("#modalCard").addEventListener("change", async e => { if (e.target.name === "motivo_consulta") { t.motivo_consulta = e.target.value; pinta();
        try { await DB.alterar("tarefas", t.id, { motivo_consulta: t.motivo_consulta }); } catch (er) { toast("⚠️ " + er.message); } return; }
      if (e.target.name !== "valor_pago") return; t.valor_pago = +e.target.value; pinta();
      try { await DB.alterar("tarefas", t.id, { valor_pago: t.valor_pago }); } catch (er) { toast("⚠️ " + er.message); } });
    $("#compEnviar").addEventListener("click", e => { if (comp && !temVP(t)) { e.preventDefault(); toast("Escolha quanto ela já pagou."); } });
    pinta();
  }
  window.addEventListener("click", e => { const a = e.target.closest && e.target.closest("a[data-comp]"); if (!a) return; e.preventDefault(); e.stopPropagation(); modalComplemento(a.dataset.comp); }, true);
  const FORMA = { pix: "Pix", cartao: "Cartão" };
  const formaTag = f => f && FORMA[f] ? `<span class="tag">${FORMA[f]}</span>` : "";
  const pillsForma = () => `<div class="pills">${Object.entries(FORMA).map(([v, l]) => `<label class="pill"><input type="radio" name="forma" value="${v}"/><span>${ic(v === "pix" ? "send" : "pag", "sm")}${l}</span></label>`).join("")}</div>`;
  const PAG = { pago: "Pago", pendente_lamina: "Falta pagar a lâmina", pendente_consulta: "Falta pagar nova consulta", pendente_complemento: "Falta complementar" };

  /* ---------- regras do consultório ---------- */
  const fb = () => abertas("feedback");
  const dvDra = () => abertas("duvida"); // o app só acompanha: a Dra. responde fora dele e dá baixa
  const dvRep = () => [];
  // Consulta paga: aguardando lâmina → (pagamento pendente) → agendar → agendada → feita
  const laminaEm = t => t.lamina_em || (t.pagamento == null ? String(t.data_ref || "").slice(0, 10) : null); // registros antigos
  const pendente = t => !!t.pagamento && t.pagamento !== "pago";
  // quando a equipe informou que agendou (o horário fica no sistema de agendamento do consultório)
  const agendadaEm = t => t.agendada_em || t.data_consulta || (t.status === "agendada" ? t.atualizado_em : null);
  // agendada = fim do acompanhamento aqui (registros antigos com status "agendada" contam como encerrados)
  // depois de pago: lâmina → a Dra. dá o retorno da análise; consulta/complemento → a Dra. informa a data e a equipe agenda
  const etapa = t => t.status === "concluida" || t.status === "agendada" ? "feita" : pendente(t) ? "pagar" : !laminaEm(t) ? "aguardando" : t.analise_pendente ? "analise" : "agendar"; // pago: vai direto para a equipe agendar (a Dra. só é avisada)
  const naEtapa = e => abertas("acompanhamento").filter(t => etapa(t) === e);
  const acAg = () => naEtapa("agendar"), acMarc = () => naEtapa("agendada"), acPagar = () => naEtapa("pagar"), acEspera = () => naEtapa("aguardando"), acLib = () => naEtapa("liberar"), acAnalise = () => naEtapa("analise");
  // quando a lâmina foi informada no app (hora exata) e por quem
  const infoLam = t => t.lamina_info_em ? new Date(t.lamina_info_em) : laminaEm(t) ? new Date(laminaEm(t) + "T12:00") : null;
  const recente = t => { const i = infoLam(t); return !!i && Date.now() - i < D; };
  const dm = v => { if (!v) return ""; const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + "T12:00") : new Date(v); return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }); };
  const txtLamina = t => { const lam = laminaEm(t); if (!lam) return "";
    let s = `lâmina chegou ${dm(lam)}`;
    if (t.lamina_info_em) s += ` · informada ${t.lamina_info_por === "dra" ? "pela Dra. " : ""}${quandoCurto(t.lamina_info_em)}`;
    return s; };
  const comSaldo = () => S.pacientes.filter(p => saldoPaciente(p.id) > 0);
  const tipoDe = t => t.tipo === "acompanhamento" ? TY[etapa(t)] : TY[t.tipo];

  Object.assign(S, { tab: "hoje", f: { inbox: "tudo", retornos: "pend", consultas: "", duvidas: "dra", pac: "todas" }, aberto: null, rascunho: {}, recentes: [], eu: "", entrar: true, pendRender: false });
  try { S.visao = localStorage.getItem("livia_visao") || ""; } catch (e) { S.visao = ""; }
  // Quem entrou define o que aparece: Dra. Lívia vê retornos, dúvidas e lâminas; a Equipe vê agendar e cobrar.
  // (no site o perfil vem do login; na página do Claude dá para escolher em Mais)
  // Equipe pode espiar o perfil da Dra. (só visualizar, nada muda)
  // S.espiar = "dra" (equipe vendo a Dra.) ou "equipe" (Dra. vendo a equipe): só visualizar
  const ehContador = () => S.espiar === "contador" || /contador/i.test(S.eu || "") || S.visao === "contador";
  const ehDra = () => S.espiar ? S.espiar === "dra" : ehDraDeVerdade();
  const ehDraDeVerdade = () => MODO === "supabase" ? /l[ií]via/i.test(S.eu || "") : S.visao ? S.visao === "dra" : /l[ií]via/i.test(S.eu || "");
  // quem pode informar que a lâmina chegou: no site, só quem entrou como Dra. Lívia (o banco também confere)
  const souDra = () => true; // a Dra. e a equipe podem informar (deixado como função caso a regra mude)
  const usarRecente = pid => { S.recentes = [pid, ...S.recentes.filter(x => x !== pid)].slice(0, 5); };

  // O que cada visão precisa fazer
  function caixa() {
    if (ehDra()) return { retornos: fb(), duvidas: dvDra(), laminas: acEspera() };
    return { agendar: acAg(), pagamentos: acPagar() };
  }
  function avisos() {
    const a = [];
    if (ehDra()) {
      fb().filter(t => estado(t) !== "ok").forEach(t => a.push(t));
      dvDra().filter(t => Date.now() - new Date(t.data_ref) < D || estado(t) !== "ok").forEach(t => a.push(t));
      acAnalise().forEach(t => a.push(t)); // lâmina paga: dar o retorno da análise
      acAg().filter(t => !t.msg_enviada_em && t.lamina_info_por !== "equipe" && Date.now() - new Date(t.pago_em || t.lamina_info_em || t.data_ref) < 3 * D).forEach(t => a.push(t)); // só aviso: pagou, a equipe agenda (o que a equipe lançou sozinha não vai para a Dra.)
    } else {
      acAg().filter(t => t.liberada_em && !t.msg_enviada_em).forEach(t => a.push(t)); // a Dra. liberou a data: agendar
      acPagar().forEach(t => a.push(t)); // pendência de pagamento: sempre avisa, com o que falta
      acAg().filter(t => infoLam(t) && Date.now() - infoLam(t) < 2 * D).forEach(t => a.push(t));
      acAg().filter(atrasada).forEach(t => a.includes(t) || a.push(t));
    }
    return a;
  }
  function contagens() {
    const late = arr => arr.filter(atrasada).length;
    return {
      retornos: { n: fb().length, late: late(fb()) },
      consultas: { n: acAg().length + acPagar().length, late: late(acAg()) },
      duvidas: { n: dvDra().length + dvRep().length, late: late([...dvDra(), ...dvRep()]) }
    };
  }

  /* ---------- casca: menu lateral, barra inferior, topo ---------- */
  const PAG_T = { hoje: "Hoje", retornos: "Retornos 72h", consultas: "Consultas", duvidas: "Dúvidas", pacotes: "Pacotes", pacientes: "Pacientes", importar: "Importar do DS", rotina: "Rotina do dia", demandas: "Pedidos para a equipe", relatorio: "Relatório de consultas", notas: "Notas fiscais", ponto: "Ponto", central: "Central" };
  function renderCasca() {
    if (ehContador()) return cascaContador();
    const c = contagens();
    const n = k => c[k] && c[k].n ? `<span class="n ${c[k].late ? "late" : ""}">${c[k].late || c[k].n}</span>` : "";
    const item = (k, icon) => `<button class="nav-i ${S.tab === k || (k === "pacientes" && S.tab === "importar") ? "on" : ""}" data-action="nav" data-tab="${k}">${ic(icon)}${PAG_T[k]}${n(k)}</button>`;
    $("#sidenav").innerHTML = item("hoje", "home") + item("rotina", "lista") + (ehDra() ? "" : item("central", "wa") + item("ponto", "clock")) + item("demandas", "send") + item("retornos", "ret") + item("consultas", "cal") + item("duvidas", "duv") + item("pacotes", "box") + item("notas", "nf") + item("relatorio", "graf") + `<div class="nav-sep"></div>` + item("pacientes", "users");
    $("#sideEu").innerHTML = `<img class="av s av-foto" src="${fotoEu()}" alt=""/><div style="flex:1;min-width:0"><div>${esc(S.eu || "Equipe")}</div><small>${ehDra() ? "Visão da Dra." : "Visão da equipe"}</small></div>${MODO === "supabase" ? `<button class="btn ghost sm" data-action="sair">Sair</button>` : ""}`;
    const tb = (k, icon, label) => { const x = c[k]; return `<button class="${S.tab === k ? "on" : ""}" data-action="nav" data-tab="${k}">${ic(icon)}<span>${label}</span>${x && x.n ? `<span class="bdg">${x.late || x.n}</span>` : ""}</button>`; };
    const maisN = c.duvidas.n + c.retornos.n;
    $("#tabbar").innerHTML = tb("hoje", "home", "Hoje") + `<button class="${S.tab === "pacientes" || S.tab === "importar" ? "on" : ""}" data-action="nav" data-tab="pacientes">${ic("users")}<span>Pacientes</span></button>` + `<button class="mais" data-action="novo" data-tipo="menu" aria-label="Novo registro">${ic("plus")}</button>` + tb("consultas", "cal", "Consultas") +
      `<button class="${["retornos", "duvidas", "pacotes", "rotina", "demandas", "relatorio", "notas", "ponto"].includes(S.tab) ? "on" : ""}" data-action="mais">${ic("menu")}<span>Mais</span>${maisN ? `<span class="bdg">${maisN}</span>` : ""}</button>`;
    const nAv = avisos().length, hr = new Date().getHours();
    const titulo = S.tab === "hoje" ? `<div class="sub">${new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</div><h1>${hr < 12 ? "Bom dia" : hr < 18 ? "Boa tarde" : "Boa noite"}${S.eu ? ", " + esc(primeiroNome(S.eu)) : ""}</h1>` : `<h1>${PAG_T[S.tab]}</h1>`;
    $("#top").innerHTML = `<div class="tt">${titulo}</div>
      <button class="searchbar" data-action="palette" aria-label="Buscar paciente">${ic("search", "sm")}<span>Buscar paciente</span><kbd>Ctrl K</kbd></button>
      <button class="icon-btn" data-action="avisos" aria-label="Avisos">${ic("sino")}${nAv ? `<span class="bdg">${nAv}</span>` : ""}</button>
      <button class="eu-foto" data-action="mais" aria-label="Meu perfil e opções"><img src="${fotoEu()}" alt=""/></button>`;
  }

  // Não redesenha enquanto alguém digita (os dados chegam ao vivo de outras pessoas)
  const digitando = () => { const a = document.activeElement; return a && a.closest && a.closest("#view") && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.id !== "busca"; };
  function render(force) {
    if (!force && digitando()) { S.pendRender = true; return; }
    S.pendRender = false;
    renderCasca();
    const v = $("#view"), y = window.scrollY;
    const f = { hoje: vHoje, retornos: vRetornos, consultas: vConsultas, duvidas: vDuvidas, pacotes: vPacotes, pacientes: vPacientes, importar: vImportar, rotina: vRotina, demandas: vDemandas, relatorio: vRelatorio, notas: vNotas, ponto: vPonto, central: vCentral }[S.tab];
    document.body.classList.toggle("espiando", !!S.espiar);
    v.innerHTML = (S.espiar ? `<div class="espiar-bar"><span><b>👀 Vendo como ${S.espiar === "dra" ? "a Dra. Lívia" : S.espiar === "contador" ? "o Contador" : "a Equipe"}</b><small>só visualizar, nada é alterado</small></span><button class="btn sm" data-action="sairEspiar">Voltar ao meu</button></div>` : "") + (MODO === "demo" ? `<div class="demo">Modo demonstração · dados de exemplo salvos só neste navegador.</div>` : "") + f();
    v.classList.toggle("entrar", S.entrar);
    $("#top").classList.toggle("seq", !!S.entrar);
    if (S.entrar) { contarAnimado(v); window.scrollTo(0, 0); surgir(v); } else window.scrollTo(0, y);
    S.entrar = false;
    // em Pacientes: no computador a busca já abre pronta para digitar
    if (S.tab === "pacientes" && (S.focoBusca || (v.classList.contains("entrar") && matchMedia("(min-width: 960px)").matches))) { const i = $("#busca"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
    const alvo = S.aberto && S.aberto.foco && $(`#view [data-exp="${S.aberto.id}"] input:not([type=hidden]):not([type=checkbox]), #view [data-exp="${S.aberto.id}"] textarea`);
    if (alvo) { alvo.focus(); S.aberto.foco = false; }
    mostrarCentral();
  }
  /* ---------- Central de atendimento (a antiga "Agenda"): fica numa camada fixa ao lado da tela,
     para não recarregar (nem perder o que se digitou) quando o app se atualiza ao vivo ---------- */
  function vCentral() { return `<div class="central-sp"></div>`; }
  function centralSrc(pid) { const p = pid && pac(pid), q = new URLSearchParams({ embed: "1", v: "20261223b" }); // v: troque ao mudar central/index.html
    if (p) { q.set("nome", primeiroNome(p.nome)); if (p.telefone) q.set("tel", so(p.telefone).replace(/^55(?=\d{10,11}$)/, "")); }
    return "central/index.html?" + q; }
  function mostrarCentral() {
    let L = $("#centralLayer"); const on = S.tab === "central" && !ehDra();
    if (!L) { if (!on) return; L = document.createElement("div"); L.id = "centralLayer"; L.className = "central-layer";
      L.innerHTML = `<iframe title="Central de atendimento" src="${centralSrc(S.centralPid)}" allow="clipboard-write"></iframe>`; $("#view").after(L); S.centralSrc = centralSrc(S.centralPid); }
    else if (on && S.centralPid !== undefined) { const src = centralSrc(S.centralPid); if (src !== S.centralSrc) { L.querySelector("iframe").src = src; S.centralSrc = src; } }
    S.centralPid = undefined;
    L.hidden = !on; document.body.classList.toggle("modo-central", on); if (on) ajustarCentral();
  }
  function ajustarCentral() { const L = $("#centralLayer"); if (!L || L.hidden) return;
    const tb = $("#tabbar"), tbH = tb && getComputedStyle(tb).display !== "none" ? tb.offsetHeight : 0;
    L.style.height = Math.max(420, innerHeight - L.getBoundingClientRect().top - tbH) + "px"; }
  addEventListener("resize", () => ajustarCentral());
  // 9 · Blocos que surgem: só quando se entra numa tela (atualizações ao vivo não piscam)
  let olhoSurge;
  function surgir(root) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    if (olhoSurge) olhoSurge.disconnect();
    const alvos = root.querySelectorAll(".h2-res, .rot-card, .rapido, .cats, .group, .rt-g > *, .rt-add, .dem, .frete-ops > *, .semana, .sqs > *, .page-acts, .chips-f, .expl, .busca, .pac-hero, .vazio, .sec-t, .espiar-bar, .dica-sw");
    let lote = 0, loteT = 0;
    olhoSurge = new IntersectionObserver(ents => {
      const agora = performance.now(); if (agora - loteT > 120) { lote = 0; loteT = agora; }
      ents.forEach(e => {
        if (!e.isIntersecting) return;
        const el = e.target; olhoSurge.unobserve(el);
        el.style.setProperty("--d", Math.min(lote++, 8) * 0.07 + "s"); el.classList.add("vis");
        // depois de aparecer, volta ao normal (o deslizar das linhas usa transform)
        setTimeout(() => { el.classList.remove("surge", "vis"); el.style.removeProperty("--d"); }, 1800);
      });
    }, { rootMargin: "0px 0px -6% 0px" });
    alvos.forEach(el => { if (el.closest(".surge")) return; el.classList.add("surge"); olhoSurge.observe(el); });
  }
  function contarAnimado(root) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    root.querySelectorAll("[data-count]").forEach(el => {
      const alvo = +el.dataset.count; if (!alvo) return; const t0 = performance.now();
      const passo = t => { const k = Math.min(1, (t - t0) / 700); el.textContent = Math.round(alvo * (1 - Math.pow(1 - k, 3))).toLocaleString("pt-BR"); if (k < 1) requestAnimationFrame(passo); };
      el.textContent = "0"; requestAnimationFrame(passo);
    });
  }
  function ir(tab) { S.tab = tab; S.entrar = true; S.aberto = null; fecharModal(); render(true); }

  /* ---------- componentes ---------- */
  const vazio = (titulo, sub = "", icone = "check", ok = true) => `<div class="vazio"><div class="ilu ${ok ? "" : "n"}">${ic(icone, "lg")}</div><b>${titulo}</b>${sub}</div>`;
  const secT = (titulo, n, extra = "", cls = "") => `<div class="sec-t ${cls}">${titulo}${n != null ? `<span class="q">${n}</span>` : ""}<span class="sp"></span>${extra}</div>`;
  const grupo = (arr, fn = linha) => `<div class="group">${arr.map(fn).join("")}</div>`;
  const chips = (k, ops) => `<div class="chips-f" role="tablist">${ops.map(([v, l, n]) => `<button class="cf ${S.f[k] === v ? "on" : ""}" data-action="filtro" data-k="${k}" data-v="${v}">${l}${n != null ? `<b>${n.toLocaleString("pt-BR")}</b>` : ""}</button>`).join("")}</div>`;

  // Avatar com anel de tempo (retornos) e selo do tipo
  function avaDe(t, p) {
    const ty = tipoDe(t), ICO = { ret: "ret", duv: "duv", lam: "hour", pag: "pag", con: "cal" };
    let anel = "";
    if (t.tipo === "feedback" && t.status !== "concluida" && t.prazo) {
      const r = 23, c = 2 * Math.PI * r, total = Math.max(1, new Date(t.prazo) - new Date(t.data_ref)), rest = new Date(t.prazo) - Date.now(), e = estado(t);
      const f = e === "late" ? 1 : Math.min(1, Math.max(0, rest / total));
      anel = `<svg class="anel" viewBox="0 0 50 50"><circle class="tr" cx="25" cy="25" r="${r}"/><circle class="ar" cx="25" cy="25" r="${r}" style="--c:${c.toFixed(1)};stroke-dasharray:${c.toFixed(1)};stroke-dashoffset:${(c * (1 - f)).toFixed(1)}"/></svg>`;
    }
    return `<div class="ava ty-${ty} ${t.tipo === "feedback" ? estado(t) : ""}">${anel}${av(p.nome)}<span class="selo">${ic(ICO[ty] || "cal", "xs")}</span></div>`;
  }

  // Uma linha = uma paciente + o que fazer + um botão
  // opt.limpo: dentro de uma aba que já diz a etapa (ex.: "Aguardando lâmina"), não repete o rótulo
  function linha(t, opt = {}) {
    if (typeof opt !== "object") opt = {};
    const p = pac(t.paciente_id), ty = tipoDe(t), aberto = S.aberto && S.aberto.id === t.id;
    const wa = txt => p.telefone ? `<a class="btn wa ic-only" href="${waTexto(p.telefone, txt)}" target="_blank" rel="noopener" title="WhatsApp" aria-label="WhatsApp">${ic("wa")}</a>` : "";
    const acao = (rot, action, icone = "check", cheia = false) => `<button class="acao ${cheia ? "cheia" : ""}" data-action="${action}" data-id="${t.id}">${ic(icone, "sm")}${rot}</button>`;
    const cancelar = `<button class="btn ghost" type="button" data-action="fecharInline">Cancelar</button>`;
    let st = "", acts = "", extra = "";
    if (t.tipo === "feedback") {
      st = `<span class="k">Pediu retorno</span><span>${quandoCurto(t.data_ref)}</span>${t.status === "concluida" ? `<span class="tag ok">feito ${fmtData(t.concluida_em)}</span>` : tagPrazo(t)}`;
      acts = t.status === "concluida" ? acao("Reabrir", "reabrir", "reabrir") : wa("") + acao("Retorno feito", "concluir", "check", true);
      if (t.descricao) extra = `<div class="txt">${esc(t.descricao)}</div>`;
    } else if (t.tipo === "duvida") {
      const desc = t.descricao ? `<div class="txt">${esc(t.descricao)}</div>` : "";
      if (t.status !== "concluida") {
        st = `<span class="k">Dúvida</span><span>avisada ${quandoCurto(t.data_ref)}</span>${tagPrazo(t)}`;
        acts = wa(ehDra() ? "" : msg("duvida_recebida", p)) + acao("Respondida", "concluir", "check", true);
      } else {
        st = `<span class="k">Dúvida respondida</span><span>${fmtData(t.concluida_em)}</span>`;
        acts = acao("Reabrir", "reabrir", "reabrir");
      }
      extra = desc;
    } else {
      const et = etapa(t), lam = laminaEm(t);
      if (et === "aguardando") {
        const dias = t.pago_em ? Math.floor((Date.now() - new Date(t.pago_em)) / D) : null;
        // espera longa pela lâmina: amarelo a partir de 30 dias, vermelho a partir de 60
        const txtDias = dias == null ? "" : dias <= 0 ? "pagou hoje" : `pagou há ${dias} ${plural(dias, "dia", "dias")}`;
        st = `<span class="k">Aguardando lâmina</span>${dias >= 60 ? `<span class="tag late"><span class="p"></span>${txtDias}</span>` : dias >= 30 ? `<span class="tag soon">${txtDias}</span>` : `<span>${txtDias}</span>`}`;
        // só a Dra. informa que a lâmina chegou; a equipe só acompanha
        acts = aberto ? "" : souDra() ? acao("Chegou", "inline", "lam", true) : `<span class="tag">aguardando a Dra.</span>`;
        if (aberto) { const k = pacoteLivre(t.paciente_id);
          extra = `<div class="exp" data-exp="${t.id}"><form class="inline-f" data-form="chegou"><input type="hidden" name="vincular" value="${t.id}"/>
            <label>A lâmina chegou em<input type="date" name="lamina_em" value="${toDateInput(new Date())}" required/></label>
            <label>Pagamento<select name="pagamento"><option value="pago">Está pago</option><option value="pendente_complemento">${PAG.pendente_complemento}</option><option value="pendente_lamina">${PAG.pendente_lamina}</option><option value="pendente_consulta">${PAG.pendente_consulta}</option></select></label>${vpCampo()}
            <button class="btn pri" type="submit">${ic("check", "sm")}Confirmar</button>${cancelar}
            ${k ? `<label class="check" style="flex-basis:100%"><input type="checkbox" name="usar_pacote" checked/>Usar 1 lâmina do pacote (tem ${saldoPaciente(t.paciente_id)})</label>` : ""}</form></div>`; }
      } else if (et === "pagar") {
        st = `<span>lâmina chegou ${dm(laminaEm(t))}</span>`;
        acts = (p.telefone ? `<a class="btn wa-ver ic-only" href="${waTexto(p.telefone, "")}" target="_blank" rel="noopener" title="Ver conversa" aria-label="Ver conversa no WhatsApp">${ic("wa")}</a>` +
          `<a class="btn wa-ag ic-only" ${/^pendente_(complemento|consulta)$/.test(t.pagamento) ? `data-comp="${t.id}"` : ""} href="${waTexto(p.telefone, msgPag(t, p))}" target="_blank" rel="noopener" title="Cobrar no WhatsApp" aria-label="Cobrar no WhatsApp">${ic("pag")}</a>` : "") + acao("Pagou", "pago", "check", true);
        if (t.descricao) extra = `<div class="txt">${esc(t.descricao)}</div>`;
      } else if (et === "analise" || et === "liberar") {
        // pagamento ok: agora é com a Dra. (retorno da análise ou informar a data)
        const txt = et === "analise" ? "Dra. dá o retorno da análise" : "Dra. informa a data da consulta";
        st = `<span class="k">Pago · com a Dra.</span><span>${txt}</span>${t.pago_em ? `<span>· pago ${dm(t.pago_em)}</span>` : ""}`;
        acts = ehDra() ? acao(et === "analise" ? "Retorno dado" : "Informar data", et === "analise" ? "analiseOk" : "liberar", et === "analise" ? "check" : "cal", true) : `<span class="tag dra-tag">aguardando a Dra.</span>`;
        if (t.descricao) extra = `<div class="txt">${esc(t.descricao)}</div>`;
      } else if (et === "agendar") {
        st = t.msg_enviada_em
          ? `<span>proposto: ${propostaTxt(t)}</span>`
          : t.liberada_em && t.proposta_data ? `<span class="k">Dra. liberou</span><span>${propostaTxt(t)}</span>${recente({ lamina_info_em: t.liberada_em }) ? `<span class="tag novo">novo</span>` : ""}`
          : `<span class="k">Agendar consulta</span>${recente(t) ? `<span class="tag novo">novo</span>` : ""}<span>${txtLamina(t)}</span>${t.pago_em ? `<span>· paga ${dm(t.pago_em)}</span>` : ""}${tagPrazo(t)}`;
        // a mensagem leva dia, hora e unidade; o horário fica no sistema de agendamento, aqui só se informa
        acts = ehDra() ? `<span class="tag">com a equipe · agendar</span>` : (p.telefone ? `<a class="btn wa-ver ic-only" href="${waTexto(p.telefone, "")}" target="_blank" rel="noopener" title="Ver conversa" aria-label="Ver conversa no WhatsApp">${ic("wa")}</a>` : "") + `<button class="btn wa-ag ic-only" data-action="msgAgendar" data-id="${t.id}" title="Mensagem de agendamento" aria-label="Mensagem de agendamento">${ic("cal")}</button>` + acao("Agendada", "agendada", "check", true);
      } else {
        // agendada: o acompanhamento segue no sistema de agendamento; "reabrir" volta para Agendar
        st = t.so_lamina ? `<span class="k">Lâmina paga · acompanhamento</span><span>${quandoCurto(t.concluida_em)}</span>` : `<span class="k">Agendada</span><span>${quandoCurto(agendadaEm(t) || t.concluida_em)}</span>`;
        acts = acao("Reabrir", "reabrir", "reabrir");
      }
    }
    // dentro de uma aba que já diz a etapa, o rótulo repetido sai
    if (opt.limpo) st = st.replace(/<span class="k">[^<]*<\/span>/, "");
    // "editar" discreto na linha de baixo (corrige paciente, data, observação ou exclui)
    if (!aberto) st += `<button class="lnk" data-action="editarTarefa" data-id="${t.id}" aria-label="Editar">${ic("edit", "xs")}editar</button><button class="lnk" data-action="comentar" data-id="${t.id}">${ic("duv", "xs")}comentar${notas(t).length ? ` (${notas(t).length})` : ""}</button>`;
    if (notas(t).length) extra += ultimaNota(t);
    const late = t.status !== "concluida" && t.status !== "agendada" && atrasada(t);
    return `<div class="row ty-${ty} ${late ? "late" : ""} ${aguardaRetorno(t) ? "aguarda" : ""}" data-card="${t.id}">${avaDe(t, p)}
      <div class="mid"><div class="nm-linha"><button class="nm" data-action="ficha" data-id="${t.paciente_id}">${esc(p.nome)}</button>${t.tipo === "acompanhamento" && pendente(t) && t.status !== "concluida" ? `<span class="pag-badge">${ic("pag", "xs")}${PAG[t.pagamento]}</span>` : ""}${t.tipo === "acompanhamento" && ["pagar", "agendar"].includes(etapa(t)) && t.status !== "concluida" && !ehDra() ? botaoMsg(t) : ""}</div><div class="st">${st}</div></div>
      <div class="acts">${acts}</div>${extra}</div>`;
  }

  // Agrupa por urgência: atrasados, hoje, próximos, sem prazo
  function porUrgencia(arr, vz, fn = linha) {
    if (!arr.length) return vz;
    const grupo = a => `<div class="group">${a.map(t => fn(t)).join("")}</div>`;
    const L = arr.filter(atrasada).sort(porPrazo), H24 = arr.filter(t => !atrasada(t) && t.prazo && new Date(t.prazo) - Date.now() < D).sort(porPrazo);
    const P = arr.filter(t => t.prazo && new Date(t.prazo) - Date.now() >= D).sort(porPrazo), N = arr.filter(t => !t.prazo);
    const comPrazo = [[L, "Atrasados", "late"], [H24, "Para hoje"]].filter(g => g[0].length).map(([a, tt, c]) => secT(tt, a.length, "", c) + grupo(a)).join("");
    // "Próximos dias" e "Sem prazo" ficam recolhidos; um toque no título abre a lista
    S.secAberta = S.secAberta || {};
    const recolhido = (chave, titulo, a) => { if (!a.length) return ""; const ab = !!S.secAberta[chave];
      return `<button class="sec-t sec-tog ${ab ? "aberto" : ""}" data-action="toggleSec" data-k="${chave}" aria-expanded="${ab}">${titulo}<span class="q">${a.length}</span><span class="sp"></span><span class="tog-txt">${ab ? "Esconder" : "Ver"}</span>${ic("seta", "sm")}</button>` + (ab ? grupo(a) : ""); };
    return comPrazo + recolhido("prox", "Próximos dias", P) + recolhido("sem", "Sem prazo", N);
  }

  /* ---------- Hoje ---------- */
  // Uma fila só para todo mundo: o que precisa de ação, do mais urgente para o menos urgente
  // mensagem (cobrança ou agendamento) já enviada: agora é esperar a paciente responder
  // botão no quadrado: marca/desmarca "mensagem enviada" (fica roxo: aguardando retorno)
  const campoMsg = t => etapa(t) === "pagar" ? "cobrado_em" : "msg_enviada_em";
  const botaoMsg = t => { const on = !!t[campoMsg(t)];
    return `<button class="msg-tog ${on ? "on" : ""}" data-action="msgToggle" data-id="${t.id}" aria-pressed="${on}" title="${on ? "Mensagem enviada " + quandoCurto(t[campoMsg(t)]) + " · toque para desmarcar" : "Toque quando enviar a mensagem"}">${ic(on ? "check" : "wa", "xs")}${on ? "Aguardando retorno" : "Mensagem enviada?"}</button>`; };
  const aguardaRetorno = t => t.tipo === "acompanhamento" && t.status !== "concluida" && ((etapa(t) === "pagar" && !!t.cobrado_em) || (etapa(t) === "agendar" && !!t.msg_enviada_em));
  function filaHoje() {
    const urg = t => (aguardaRetorno(t) ? 10 : 0) + (atrasada(t) ? 0 : t.prazo && new Date(t.prazo) - Date.now() < D ? 1 : t.prazo ? 2 : 3);
    // cada um vê o que é seu: a Dra. os retornos e dúvidas; a equipe agendar e cobrar
    return (ehDra() ? [...fb(), ...dvDra(), ...acLib(), ...acAnalise()] : [...acAg(), ...acPagar()]).sort((a, b) => urg(a) - urg(b) || porPrazo(a, b));
  }
  // O que fazer com cada item, em palavras simples
  function passo(t) {
    const p = pac(t.paciente_id), et = t.tipo === "acompanhamento" ? etapa(t) : null;
    if (t.tipo === "feedback") return { ty: "ret", k: "Dar retorno", sub: `pediu ${quandoCurto(t.data_ref)}`, rot: "Retorno feito", act: "concluir", wa: "" };
    if (t.tipo === "duvida") return { ty: "duv", k: "Responder dúvida", sub: `avisada ${quandoCurto(t.data_ref)}`, rot: "Respondida", act: "concluir", wa: "" };
    if (et === "pagar") return { ty: t.cobrado_em ? "agu" : "pag", k: PAG[t.pagamento] || "Pagamento pendente", sub: `lâmina chegou ${dm(laminaEm(t))}`, rot: "Pagou", act: "pago", wa: msgPag(t, p), waCobrar: true };
    if (et === "analise") return { ty: "lam", k: "Dar retorno da análise", sub: `lâmina paga ${dm(t.pago_em)} · chegou ${dm(laminaEm(t))}`, rot: "Retorno dado", act: "analiseOk", wa: "" };
    if (et === "liberar") return { ty: "con", k: "Informar data da consulta", sub: `${t.pagamento ? "pagamento ok" : ""}${t.pago_em ? " · pago " + dm(t.pago_em) : ""} · a equipe agenda depois`, rot: "Informar data", act: "liberar", wa: "" };
    if (t.msg_enviada_em) return { ty: "agu", k: "Marcar consulta", sub: `proposto: ${propostaTxt(t)}`, rot: "Agendada", act: "agendada", waAcao: true };
    return { ty: "con", k: "Marcar consulta", sub: t.liberada_em && t.proposta_data ? `Dra. liberou: ${propostaTxt(t)}` : `${txtLamina(t)}${t.pago_em ? " · paga " + dm(t.pago_em) : ""}`, rot: "Agendada", act: "agendada", waAcao: true };
  }
  const ICO_TY = { ret: "ret", duv: "duv", pag: "pag", con: "cal", lam: "hour", agu: "wa" };
  function vHoje() {
    const fila = filaHoje(), esp = acEspera().sort((a, b) => new Date(a.pago_em || a.data_ref) - new Date(b.pago_em || b.data_ref));
    const late = fila.filter(atrasada).length;
    const hj = new Date().toDateString();
    const feitosHoje = S.tarefas.filter(t => t.concluida_em && new Date(t.concluida_em).toDateString() === hj).length + S.tarefas.filter(t => t.lamina_info_em && new Date(t.lamina_info_em).toDateString() === hj).length;
    const pct = fila.length + feitosHoje ? Math.round(100 * feitosHoje / (fila.length + feitosHoje)) : 100;
    const R = 26, C = 2 * Math.PI * R;
    const anel = `<div class="h2-anel"><svg viewBox="0 0 60 60"><circle class="tr" cx="30" cy="30" r="${R}"/><circle class="ar" cx="30" cy="30" r="${R}" style="--c:${C.toFixed(1)};stroke-dasharray:${C.toFixed(1)};stroke-dashoffset:${(C * (1 - pct / 100)).toFixed(1)}"/></svg><span>${pct}<small>%</small></span></div>`;
    const frase = !fila.length ? `<b>Tudo em dia ✨</b><span>Nenhuma pendência agora.${feitosHoje ? ` ${feitosHoje} ${plural(feitosHoje, "resolvida", "resolvidas")} hoje.` : ""}</span>`
      : `<b><span class="num" data-count="${fila.length}">${fila.length}</span> ${plural(fila.length, "coisa", "coisas")} para resolver</b><span>${late ? `<i class="pt late"></i>${late} ${plural(late, "atrasada", "atrasadas")} · ` : ""}${feitosHoje} ${plural(feitosHoje, "feita", "feitas")} hoje</span>`;
    const resumo = `<section class="h2-res">${anel}<div class="h2-fr">${frase}</div></section>`;

    // 1) Cartão "Próxima": a paciente mais urgente, com um botão grande para resolver
    S.pulados = S.pulados || [];
    const naFila = fila.filter(t => !S.pulados.includes(t.id));
    if (!naFila.length && fila.length) S.pulados = [];
    // o cartão continua na mesma paciente quando chega atualização ao vivo (não troca debaixo do dedo)
    const atual = naFila.find(t => t.id === S.focoAnt) || naFila[0] || fila[0];
    let foco = "";
    if (atual) {
      const ps = passo(atual), p = pac(atual.paciente_id), i = fila.indexOf(atual);
      const wa = !S.espiar && ps.waCobrar && p.telefone ? `<a class="btn wa-ver foco-wa2" href="${waTexto(p.telefone, "")}" target="_blank" rel="noopener">${ic("wa", "sm")}Conversa</a><a class="btn wa-ag foco-wa2" ${/^pendente_(complemento|consulta)$/.test(atual.pagamento) ? `data-comp="${atual.id}"` : ""} href="${waTexto(p.telefone, ps.wa)}" target="_blank" rel="noopener">${ic("pag", "sm")}${atual.cobrado_em ? "Cobrar de novo" : "Cobrar"}</a>`
        : S.espiar && p.telefone ? `<a class="btn wa foco-wa" href="${waTexto(p.telefone, "")}" target="_blank" rel="noopener">${ic("wa")}WhatsApp</a>` : ps.waAcao ? (p.telefone ? `<a class="btn wa-ver foco-wa2" href="${waTexto(p.telefone, "")}" target="_blank" rel="noopener">${ic("wa", "sm")}Conversa</a>` : "") + `<button class="btn wa-ag foco-wa2" data-action="msgAgendar" data-id="${atual.id}">${ic("cal", "sm")}Agendar</button>`
        : p.telefone ? `<a class="btn wa ic-only foco-wa" href="${waTexto(p.telefone, ps.wa)}" target="_blank" rel="noopener" aria-label="WhatsApp">${ic("wa")}</a>` : "";
      const novoFoco = S.focoAnt !== atual.id || S.focoChega; S.focoAnt = atual.id; S.focoChega = false; S.focoFila = fila.map(t => t.id);
      foco = `<section class="foco ty-${ps.ty} ${atrasada(atual) ? "late" : ""} ${novoFoco ? "chega" : ""} ${fila.length > 1 ? "pilha" : ""}" data-foco="${atual.id}">
        <div class="foco-top"><span class="foco-k">${ic(ICO_TY[ps.ty], "sm")}${ps.k}</span>${fila.length > 1 ? `<span class="foco-nav"><button class="foco-seta" data-action="focoNav" data-d="-1" aria-label="Anterior">${ic("seta", "sm")}</button><span class="foco-n">${i + 1} de ${fila.length}</span><button class="foco-seta" data-action="focoNav" data-d="1" aria-label="Próxima">${ic("seta", "sm")}</button></span>` : `<span class="foco-n">1 de 1</span>`}</div>
        <button class="foco-pac" data-action="ficha" data-id="${atual.paciente_id}">${avaDe(atual, p)}<span><b>${esc(p.nome)}</b><small>${ps.sub}</small></span>${ic("seta", "sm")}</button>
        ${tagPrazo(atual) || ps.waCobrar || ps.waAcao ? `<div class="foco-tag">${tagPrazo(atual)}${(ps.waCobrar || ps.waAcao) && !S.espiar ? botaoMsg(atual) : ""}</div>` : ""}${atual.descricao ? `<p class="foco-txt">${esc(atual.descricao)}</p>` : ""}${notas(atual).length ? ultimaNota(atual, "foco-com") : ""}<button class="foco-comentar" data-action="comentar" data-id="${atual.id}">${ic("duv", "xs")}${notas(atual).length ? `Comentários (${notas(atual).length})` : "Adicionar comentário"}</button>
        <div class="foco-acts ${(ps.waAcao || (ps.waCobrar && p.telefone)) && !S.espiar ? "dois-wa" : ""}"><button class="acao cheia foco-ok" data-action="${ps.act}" data-id="${atual.id}">${ic("check", "sm")}${ps.rot}</button>${wa}${fila.length > 1 ? `<button class="btn ghost foco-pula" data-action="pular" data-id="${atual.id}">Depois${ic("seta", "sm")}</button>` : ""}</div>
        ${fila.length > 1 ? `<div class="foco-dica">deslize → resolver · ← deixar para depois</div><div class="foco-dica2">← arraste para ver as outras →</div>` : ""}</section>`;
    } else {
      foco = `<section class="foco vazio-f"><div class="ilu">${ic("check", "lg")}</div><b>Nada esperando você</b><span>Quando algo chegar, aparece aqui.</span></section>`;
    }

    // 2) Registrar em um toque
    const rp = (tipo, ty, icone, l) => `<button class="rp ty-${ty}" data-action="novo" data-tipo="${tipo}"><span class="bol">${ic(icone)}</span><span>${l}</span></button>`;
    const rapido = `<div class="sec-t">Registrar</div><div class="rapido">${rp("feedback", "ret", "ret", "Pediu retorno")}${rp("duvida", "duv", "duv", "Tem dúvida")}${ehDra() ? "" : rp("pagou", "pag", "pag", "Pagou consulta")}${souDra() ? rp("chegou", "lam", "lam", "Lâmina chegou") : ""}${ehDra() ? `<button class="rp ty-con" data-action="demanda"><span class="bol">${ic("send")}</span><span>Pedir à equipe</span></button>` : ""}</div>`;

    // 3) Categorias: só as que têm algo; o toque filtra a lista aqui mesmo
    const cats = (ehDra() ? [["retornos", "ret", "ret", "Retornos", fb()], ["duvidas", "duv", "duv", "Dúvidas", dvDra()], ["analise", "lam", "lam", "Retorno da análise", acAnalise()]]
      : [["agendar", "con", "cal", "Marcar consulta", acAg()], ["pagar", "pag", "pag", "Pagamentos", acPagar()]]).concat([["esperando", "lam", "hour", "Aguardando lâmina", esp]]);
    if (!cats.some(c => c[0] === S.f.inbox && c[4].length)) S.f.inbox = "tudo";
    const comItens = cats.filter(c => c[4].length), semItens = cats.filter(c => !c[4].length);
    const cat = ([k, ty, icone, l, arr]) => { const n = arr.filter(atrasada).length;
      return `<button class="cat ty-${ty} ${S.f.inbox === k ? "on" : ""}" data-action="cat" data-v="${k}" aria-pressed="${S.f.inbox === k}"><span class="bol">${ic(icone, "sm")}</span><b>${arr.length}</b><span class="l">${l}</span>${n ? `<i class="pt late" title="${n} atrasado"></i>` : ""}</button>`; };
    const categorias = `<div class="sec-t">Tudo em aberto${S.f.inbox !== "tudo" ? `<span class="sp"></span><button class="lnk" data-action="cat" data-v="tudo">ver tudo</button>` : ""}</div>
      <div class="cats">${comItens.map(cat).join("")}${catNF()}${catSemData()}</div>${semItens.length && comItens.length ? `<p class="cats-ok">${ic("check", "xs")}Em dia: ${semItens.map(c => c[3].toLowerCase()).join(", ")}</p>` : ""}`;

    // 4) A lista
    let lista;
    if (S.f.inbox === "tudo") {
      S.secAberta = S.secAberta || {};
      const ab = !!S.secAberta.esp;
      lista = porUrgencia(fila, "") + (esp.length ? `<button class="sec-t sec-tog ${ab ? "aberto" : ""}" data-action="toggleSec" data-k="esp" aria-expanded="${ab}">Aguardando lâmina<span class="q">${esp.length}</span><span class="sp"></span><span class="tog-txt">${ab ? "Esconder" : "Ver"}</span>${ic("seta", "sm")}</button>${ab ? grupo(esp) : ""}` : "");
    } else {
      const c = cats.find(x => x[0] === S.f.inbox);
      lista = S.f.inbox === "esperando" ? grupo(c[4]) : porUrgencia(c[4], "", t => linha(t, { limpo: true }));
    }
    let dicaVista = true; try { dicaVista = !!localStorage.getItem("livia_dica_sw"); } catch (e) { }
    const dica = !dicaVista && matchMedia("(pointer: coarse)").matches && fila.length > 1 ? `<div class="dica-sw">👉 Na lista também dá para deslizar: direita resolve, esquerda edita</div>` : "";
    if (S.fazerAnt > 0 && fila.length === 0) setTimeout(comemorar, 350);
    S.fazerAnt = fila.length;
    return `<div class="hoje solo h2"><div>${resumo}${ehDra() ? "" : painelTopo()}${foco}${rapido}${comItens.length ? categorias + dica + `<div class="h2-lista">${lista}</div>` : catNF() ? categorias : ""}${resumoSemana()}</div></div>`;
  }

  /* ---------- Rotina do dia (checklist da secretária) ---------- */
  const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const maisDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const util = d => d.getDay() >= 1 && d.getDay() <= 5;
  const proxUtil = d => { let x = maisDias(d, 1); while (!util(x)) x = maisDias(x, 1); return x; };
  const antUtil = d => { let x = maisDias(d, -1); while (!util(x)) x = maisDias(x, -1); return x; };
  const ddmm = d => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  // As tarefas fixas de cada dia útil (a agenda da Dra. e as salas da Livance vêm do config.js)
  function tarefasDoDia(d) {
    if (!util(d)) return [];
    const LOC = CFG.agendaSemana, LIV = CFG.livance, wd = d.getDay(), pu = proxUtil(d), out = [];
    const t = (grupo, chave, titulo, sub, extra = {}) => out.push({ grupo, chave, titulo, sub, ...extra });
    t("Atendimento", "confirmar", pu.getDay() === wd + 1 ? `Confirmar pacientes de amanhã (${DIAS[pu.getDay()]})` : `Confirmar pacientes de ${DIAS[pu.getDay()]}`, `${LOC[pu.getDay()] || "agenda"} · ${ddmm(pu)}${pu.getDay() === 5 ? " · se for a sexta do mês" : ""} · e a agenda extra, se tiver`, { forte: true });
    t("Atendimento", "mensagens", "Responder todas as mensagens", "WhatsApp e Instagram");
    t("Atendimento", "leads", "Reativar leads", "quem conversou e ainda não agendou");
    // Livance: reservar 4 semanas antes, pôr os nomes na véspera e cancelar o que sobrar no dia
    if (wd === CFG.livanceReservaDia) {
      const alvo = maisDias(d, 28), seg = maisDias(alvo, 1 - alvo.getDay());
      t("Livance", "livance-reservar", "Reservar as salas da Livance", `para a semana de ${ddmm(seg)} (4 semanas à frente): ${LIV.map(l => `${l.local} ${DIAS[l.dia].slice(0, 3)} ${ddmm(maisDias(seg, l.dia - 1))}`).join(" · ")}`, { forte: true });
    }
    LIV.forEach(l => {
      if (proxUtil(d).getDay() === l.dia) t("Livance", `livance-nomes-${l.dia}`, `Livance ${l.local}: pôr os nomes das pacientes de amanhã`, "cadastrar os nomes e cancelar as salas que sobraram · deixe 1 ou 2 horários livres para encaixe");
      if (wd === l.dia) t("Primeiro: antes do 1º horário", `livance-cancelar-${l.dia}`, `Livance ${l.local}: cancelar os horários vagos`, "até 30 min antes de cada horário (o ideal é 30 a 15 min), senão a Dra. paga a sala", { urgente: true });
    });
    // o que tem hora certa vem primeiro
    out.sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0));
    if (ymd(d) === diaDoMes(d, 1)) t("Financeiro", "agenda-mes", "Importar o relatório de agenda do mês passado", "DS → relatório da agenda em PDF → Mais → Relatório de consultas", { vai: ["relatorio"] });
    if (ymd(d) === diaDoMes(d, 1)) t("Financeiro", "backup", "Baixar a cópia de segurança do app", "Mais → Cópia de segurança · guarde a planilha num lugar seguro");
    t("Financeiro", "notas", "Lançar as notas fiscais na planilha do contador", "quem pagou para o CNPJ, por link ou no cartão", { forte: true });
    t("Financeiro", "cobrar", "Cobrar pagamentos pendentes", "", { n: () => acPagar().length, vai: ["consultas", "consultas", "pagar"] });
    t("Acompanhamento", "agendar", "Agendar quem já recebeu a lâmina", "consulta paga e lâmina chegou", { n: () => acAg().length, vai: ["consultas", "consultas", "agendar"] });
    t("Acompanhamento", "pendencias", "Conferir retornos e dúvidas com a Dra.", "ver se nada está passando do prazo", { n: () => fb().length + dvDra().length, vai: ["hoje"] });
    return out;
  }
  const feitoEm = (dia, chave) => S.rotina.find(r => r.dia === dia && r.chave === chave && r.feito_em);
  function rotinaHoje() {
    const hoje = new Date(), dia = ymd(hoje), fixas = tarefasDoDia(hoje).map(x => ({ ...x, dia }));
    const extras = S.rotina.filter(r => r.dia === dia && r.chave.startsWith("extra")).sort((a, b) => (a.criado_em || "").localeCompare(b.criado_em || ""))
      .map(r => ({ grupo: "Só hoje", chave: r.chave, titulo: r.texto, sub: "", dia, id: r.id }));
    // o que ficou por fazer no último dia útil (se a rotina foi usada naquele dia); "cancelar" e "confirmar" valem só no dia
    const ant = antUtil(hoje), da = ymd(ant);
    const usou = S.rotina.some(r => r.dia === da);
    const ontem = usou ? [...tarefasDoDia(ant).filter(x => !/cancelar|confirmar/.test(x.chave)), ...S.rotina.filter(r => r.dia === da && r.chave.startsWith("extra")).map(r => ({ chave: r.chave, titulo: r.texto, sub: "" }))]
      .filter(x => !feitoEm(da, x.chave)).map(x => ({ ...x, grupo: "Ficou de " + (ant.getDay() === hoje.getDay() - 1 ? "ontem" : DIAS[ant.getDay()]), dia: da, deOntem: true })) : [];
    const todas = [...ontem, ...demandasDoDia(hoje), ...fixas, ...extras];
    const feitas = todas.filter(x => feitoEm(x.dia, x.chave)).length;
    return { todas, feitas, faltam: todas.length - feitas, dia };
  }
  // Pendências de pagamento novas: a equipe vê na hora, com o que está faltando
  const lerVistas = () => { try { return JSON.parse(localStorage.getItem("livia_pend_vistas") || "[]"); } catch (e) { return []; } };
  const chavePend = t => t.id + ":" + t.pagamento;
  function alertaPendencias() {
    const vistas = lerVistas(), novas = acPagar().filter(t => !vistas.includes(chavePend(t)));
    if (!novas.length) return "";
    const pedirAviso = "Notification" in window && Notification.permission === "default";
    let min = false; try { min = localStorage.getItem("livia_ap_min") === "1"; } catch (e) { }
    return `<section class="alerta-pag ${min ? "min" : ""}"><button class="ap-top ap-tog" data-action="apToggle" aria-expanded="${!min}">${ic("pag", "sm")}<b>${novas.length === 1 ? "Nova pendência de pagamento" : novas.length + " pendências de pagamento novas"}</b><span class="ap-seta">${ic("seta", "sm")}</span></button>
      ${min ? "" : novas.map(t => { const p = pac(t.paciente_id), quem = t.lamina_info_por === "dra" ? "pela Dra." : t.lamina_info_por === "equipe" ? "pela equipe" : "";
        return `<div class="ap-it"><button class="ap-nm" data-action="ficha" data-id="${p.id}">${esc(p.nome)}</button>
          <div class="ap-falta">${esc(PAG[t.pagamento] || "Pagamento pendente")}</div>
          <small>${laminaEm(t) ? "lâmina chegou " + dm(laminaEm(t)) : ""}${t.lamina_info_em ? ` · registrado ${quem ? quem + " " : ""}${quandoCurto(t.lamina_info_em)}` : ""}</small>
          <div class="ap-bts">${temTel(p) ? `<a class="btn wa sm" ${/^pendente_(complemento|consulta)$/.test(t.pagamento) ? `data-comp="${t.id}"` : ""} href="${waTexto(p.telefone, msgPag(t, p))}" target="_blank" rel="noopener">${ic("wa", "sm")}Cobrar no WhatsApp</a>` : ""}<button class="btn sm" data-action="pendVista" data-k="${chavePend(t)}">${ic("check", "sm")}Ok, vi</button></div></div>`; }).join("")}
      ${pedirAviso ? `<button class="lnk ap-notif" data-action="ativarAvisos">${ic("sino", "xs")}Avisar também com notificação neste aparelho</button>` : ""}</section>`;
  }
  // quando chega uma pendência nova ao vivo (a Dra. registrou agora), avisa na hora
  function avisarNovasPendencias() {
    const dra = ehDraDeVerdade();
    // equipe: novas cobranças e datas liberadas pela Dra.; Dra.: pagamentos confirmados (informar data / dar retorno)
    const itens = dra ? [...acAg().filter(t => !t.msg_enviada_em && t.lamina_info_por !== "equipe").map(t => [t, "lib"]), ...acAnalise().map(t => [t, "ana"])]
      : [...acPagar().map(t => [t, "pag:" + t.pagamento]), ...acAg().filter(t => t.liberada_em && !t.msg_enviada_em).map(t => [t, "dat"])];
    const chave = ([t, k]) => t.id + ":" + k, conhecidas = S.pendConhecidas;
    S.pendConhecidas = new Set(itens.map(chave));
    if (!conhecidas) return; // primeira carga: só aprende
    const novas = itens.filter(x => !conhecidas.has(chave(x)));
    if (!novas.length) return;
    const [t, k] = novas[0], nome = primeiroNome(pac(t.paciente_id).nome);
    const txt = k === "lib" ? `💳 ${nome} pagou · a equipe vai agendar a consulta` : k === "ana" ? `💳 ${nome} pagou a lâmina · dar o retorno da análise`
      : k === "dat" ? `📅 Dra. liberou a data de ${nome} · ${propostaTxt(t)} · agendar` : `💳 ${nome}: ${(PAG[t.pagamento] || "pagamento pendente").toLowerCase()}`;
    const fim2 = txt + (novas.length > 1 ? ` (+${novas.length - 1})` : "");
    toast(fim2); try { navigator.vibrate && navigator.vibrate([30, 60, 30]); } catch (e) { }
    try { if ("Notification" in window && Notification.permission === "granted" && document.hidden) new Notification("Acompanhamento", { body: fim2.replace(/^\S+ /, ""), icon: "icones/icone-192.png", tag: "pend-" + t.id + k }); } catch (e) { }
  }

  // Lâminas recebidas dentro do acompanhamento (sem cobrança nem consulta): avisar a paciente que chegou
  const recebidasParaAvisar = () => S.tarefas.filter(t => t.tipo === "acompanhamento" && t.so_lamina && !t.aviso_recebida_em && t.lamina_info_em && Date.now() - new Date(t.lamina_info_em) < 14 * D)
    .sort((a, b) => new Date(a.lamina_info_em) - new Date(b.lamina_info_em));
  function cartaoRecebidas() {
    const arr = recebidasParaAvisar(); if (!arr.length) return "";
    return `<section class="recebidas"><div class="ap-top">${ic("lam", "sm")}<b>${arr.length === 1 ? "Lâmina recebida · avisar a paciente" : arr.length + " lâminas recebidas · avisar as pacientes"}</b></div>
      ${arr.map(t => { const p = pac(t.paciente_id);
        return `<div class="ap-it"><button class="ap-nm" data-action="ficha" data-id="${p.id}">${esc(p.nome)}</button>
          <small>lâmina chegou ${dm(laminaEm(t))}${t.lamina_info_em ? " · registrada " + quandoCurto(t.lamina_info_em) : ""}</small>
          <div class="ap-bts">${temTel(p) ? `<a class="btn wa sm" href="${waTexto(p.telefone, msg("lamina_recebida", p))}" target="_blank" rel="noopener" data-avisa-recebida="${t.id}">${ic("wa", "sm")}Avisar no WhatsApp</a>` : ""}<button class="btn sm" data-action="avisoRecebida" data-id="${t.id}">${ic("check", "sm")}Avisada</button></div></div>`; }).join("")}</section>`;
  }
  async function marcarAvisoRecebida(id, silencioso) {
    try { await DB.alterar("tarefas", id, { aviso_recebida_em: nowISO() }); await carregar(); render(true); if (!silencioso) toast("Paciente avisada ✓"); } catch (e) { toast("⚠️ " + e.message); }
  }
  document.addEventListener("click", e => { const a = e.target.closest && e.target.closest("a[data-avisa-recebida]"); if (a && !S.espiar) setTimeout(() => marcarAvisoRecebida(a.dataset.avisaRecebida, true), 400); }, true);
  // Topo da tela Hoje (equipe): Central em destaque + painel de atalhos no estilo do "Registrar"
  function painelTopo() {
    const central = `<button class="pt-central" data-action="nav" data-tab="central"><span class="bol">${ic("wa")}</span><span class="tx"><b>Central de atendimento</b><small>mensagens prontas e criar agenda</small></span>${ic("seta", "sm")}</button>`;
    const tiles = [];
    const dia = ymd(new Date());
    if (!ehContador() && (jornadaMin(dia) || pontoDe(dia).length)) { const prox = proximaMarca(dia), f = folgaDe(dia), m = marcas(dia), ult = PONTO_T.filter(([k]) => m[k]).pop();
      tiles.push(`<button class="rp pt-tile ty-${prox ? "pag" : "duv"}" data-action="nav" data-tab="ponto"><span class="bol">${ic("clock")}</span><span>Ponto</span><em class="pt-st ${prox ? "pend" : ""}">${f ? "folga" : prox ? prox[1] : "dia fechado"}${!f && ult && prox ? " · " + hm(m[ult[0]].hora) : ""}</em></button>`); }
    const r = rotinaHoje();
    if (r.todas.length) { const liv = r.todas.some(x => /^livance/.test(x.chave) && !feitoEm(x.dia, x.chave));
      tiles.push(`<button class="rp pt-tile ty-con" data-action="nav" data-tab="rotina"><span class="bol">${ic(r.feitas === r.todas.length ? "check" : "lista")}</span><span>Rotina</span><em class="pt-st ${liv ? "pend" : ""}">${r.feitas}/${r.todas.length}${liv ? " · Livance" : ""}</em></button>`); }
    const nf = nfFaltam().filter(n => refNF(n) >= "2026-12-01").length;
    tiles.push(`<button class="rp pt-tile ty-pag" data-action="tile" data-tab="notas" data-k="nf" data-v="${nf ? "faltam" : "emitir"}"><span class="bol">${ic("nf")}</span><span>Notas</span><em class="pt-st ${nf ? "pend" : ""}">${nf ? nf + " sem dados" : "em dia"}</em></button>`);
    const rec = recebidasParaAvisar().length;
    if (rec) tiles.push(`<button class="rp pt-tile ty-lam" data-action="avisarRecebidas"><span class="bol">${ic("lam")}</span><span>Avisar lâmina</span><em class="pt-st pend">${rec} ${plural(rec, "paciente", "pacientes")}</em></button>`);
    return central + `<div class="rapido pt-painel" style="--n:${tiles.length}">${tiles.join("")}</div>`;
  }
  function cartaoRotina() {
    const r = rotinaHoje(); if (!r.todas.length) return "";
    const prox = r.todas.find(x => !feitoEm(x.dia, x.chave));
    const liv = r.todas.filter(x => /^livance/.test(x.chave) && !feitoEm(x.dia, x.chave)); // financeiro: pisca até resolver
    return `<button class="rot-card ${prox ? "" : "ok"} ${liv.length ? "livance-pend" : ""}" data-action="nav" data-tab="rotina"><span class="bol">${ic(prox ? "lista" : "check")}</span>
      <span class="rot-tx"><b>Rotina do dia</b><small>${prox ? "agora: " + esc(prox.titulo) : "tudo feito hoje ✨"}</small>${liv.length ? `<em class="rot-liv">⚠️ Livance pendente: ${esc(liv[0].titulo.replace(/^Livance\s*/, ""))}${liv.length > 1 ? ` (+${liv.length - 1})` : ""}</em>` : ""}</span>
      <span class="rot-pg"><b>${r.feitas}/${r.todas.length}</b><i><i style="width:${Math.round(100 * r.feitas / r.todas.length)}%"></i></i></span></button>`;
  }
  function vRotina() {
    const hoje = new Date(), wd = hoje.getDay();
    if (!util(hoje)) { const pu = proxUtil(hoje); return `<div class="narrow">${`<div class="group">${vazio("Fim de semana 🌿", `<span>A rotina volta ${DIAS[pu.getDay()]}, ${ddmm(pu)}.</span>`)}</div>`}</div>`; }
    const r = rotinaHoje(), pct = Math.round(100 * r.feitas / Math.max(1, r.todas.length));
    const R = 26, C = 2 * Math.PI * R;
    const local = CFG.agendaSemana[wd], pu = proxUtil(hoje);
    const topo = `<section class="rot-hero"><div class="h2-anel"><svg viewBox="0 0 60 60"><circle class="tr" cx="30" cy="30" r="${R}"/><circle class="ar" cx="30" cy="30" r="${R}" style="stroke-dasharray:${C.toFixed(1)};stroke-dashoffset:${(C * (1 - pct / 100)).toFixed(1)}"/></svg><span>${pct}<small>%</small></span></div>
      <div class="h2-fr"><b>${r.faltam ? `Faltam ${r.faltam} de ${r.todas.length}` : "Rotina completa ✨"}</b><span>Hoje a Dra. atende: <strong>${local || "—"}</strong> · ${DIAS[pu.getDay()]}: <strong>${CFG.agendaSemana[pu.getDay()] || "—"}</strong></span></div></section>`;
    const grupos = [];
    r.todas.forEach(x => { let g = grupos.find(g => g.nome === x.grupo); if (!g) grupos.push(g = { nome: x.grupo, itens: [] }); g.itens.push(x); });
    const item = x => {
      const f = feitoEm(x.dia, x.chave), n = x.n ? x.n() : null;
      const quem = f ? `<small class="rt-quem">${ic("check", "xs")}feito ${quandoCurto(f.feito_em)}${f.feito_por ? " · " + esc(primeiroNome(f.feito_por)) : ""}</small>` : "";
      return `<div class="rt ${f ? "ok" : ""} ${x.urgente && !f ? "urg" : ""} ${x.forte && !f ? "forte" : ""} ${/^livance/.test(x.chave) && !f ? "livance-pend" : ""}">
        <button class="rt-chk" data-action="rotina" data-k="${esc(x.chave)}" data-dia="${x.dia}" aria-pressed="${!!f}" aria-label="${f ? "Desmarcar" : "Marcar como feito"}: ${esc(x.titulo)}"><span class="cx">${ic("check", "sm")}</span>
          <span class="rt-mid"><b>${esc(x.titulo)}</b>${x.sub ? `<span>${esc(x.sub)}</span>` : ""}${quem}</span></button>
        ${n != null ? `<button class="rt-n ${n ? "" : "zero"}" data-action="tile" data-tab="${x.vai[0]}" data-k="${x.vai[1] || ""}" data-v="${x.vai[2] || ""}" title="Abrir">${n}${ic("seta", "xs")}</button>` : ""}
        ${x.id ? `<button class="rt-x" data-action="rotinaExtraX" data-id="${x.id}" aria-label="Remover">${ic("x", "xs")}</button>` : ""}</div>`;
    };
    const soHoje = grupos.find(g => g.nome === "Só hoje"); if (soHoje) grupos.splice(grupos.indexOf(soHoje), 1);
    const lista = grupos.map(g => secT(g.nome, null, "", g.nome.startsWith("Ficou") ? "late" : "") + `<div class="rt-g">${g.itens.map(item).join("")}</div>`).join("");
    const add = `<form class="rt-add" data-form="rotinaExtra"><input name="texto" placeholder="＋ Tarefa só de hoje (ex.: agenda extra de sábado)" autocomplete="off" required maxlength="140"/><button class="btn pri" type="submit">Adicionar</button></form>`;
    return `<div class="narrow rotina">${topo}${lista}${secT("Só hoje")}${soHoje ? `<div class="rt-g" style="margin-bottom:8px">${soHoje.itens.map(item).join("")}</div>` : ""}${add}</div>`;
  }
  async function marcarRotina(el) {
    const { k, dia } = el.dataset, f = feitoEm(dia, k), linhaEl = el.closest(".rt");
    try { navigator.vibrate && navigator.vibrate(f ? 8 : 18); } catch (e) { }
    if (!f && linhaEl && !matchMedia("(prefers-reduced-motion: reduce)").matches) { linhaEl.classList.add("marcando"); confete(el.querySelector(".cx")); }
    try {
      if (f) { if (k.startsWith("extra")) await DB.alterar("rotina", f.id, { feito_em: null, feito_por: null }); else await DB.excluir("rotina", f.id); }
      else {
        const ex = S.rotina.find(r => r.dia === dia && r.chave === k);
        if (ex) await DB.alterar("rotina", ex.id, { feito_em: nowISO(), feito_por: S.eu || null });
        else await DB.inserir("rotina", [{ dia, chave: k, feito_em: nowISO(), feito_por: S.eu || null }]);
      }
      await carregar(); setTimeout(() => render(true), f ? 0 : 280);
      const r = rotinaHoje(); if (!f && r.todas.length && !r.faltam) setTimeout(comemorar, 400);
    } catch (e) { toast("⚠️ " + e.message); }
  }

  /* ---------- Pedidos da Dra. para a equipe ---------- */
  const DIAS_CURTO = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  const listaE = arr => arr.length < 2 ? arr.join("") : arr.slice(0, -1).join(", ") + " e " + arr[arr.length - 1];
  function freqTxt(d) {
    if (d.freq === "dia") return "todo dia (segunda a sexta)";
    if (d.freq === "semana") return "toda " + listaE((d.dias || []).slice().sort().map(n => DIAS[n]));
    if (d.freq === "mes") return `todo mês, dia ${d.dia_mes}`;
    const hj = ymd(new Date());
    return !d.data || d.data === hj ? "só hoje" : d.data > hj ? `só uma vez · ${ddmm(new Date(d.data + "T12:00"))}` : `só uma vez · desde ${ddmm(new Date(d.data + "T12:00"))}`;
  }
  // o dia útil do mês em que um pedido mensal aparece (se cair no fim de semana, vai para o próximo dia útil)
  function diaDoMes(d, n) { const ult = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); let x = new Date(d.getFullYear(), d.getMonth(), Math.min(n, ult)); while (!util(x)) x = maisDias(x, 1); return ymd(x); }
  function demandasDoDia(d) {
    const dia = ymd(d), wd = d.getDay();
    return S.demandas.filter(x => x.ativa !== false).filter(x => {
      if (x.freq === "uma") { const f = S.rotina.find(r => r.chave === "dem:" + x.id && r.feito_em); return (x.data || dia) <= dia && (!f || f.dia === dia); }
      if (!util(d)) return false;
      if (x.freq === "dia") return true;
      if (x.freq === "semana") return (x.dias || []).includes(wd);
      if (x.freq === "mes") return diaDoMes(d, x.dia_mes || 1) === dia;
      return false;
    }).sort((a, b) => (a.criado_em || "").localeCompare(b.criado_em || ""))
      .map(x => ({ grupo: "Pedidos da Dra.", chave: "dem:" + x.id, titulo: x.texto, sub: freqTxt(x) + (x.freq === "uma" && x.data && x.data < dia ? " · ainda não feito" : ""), dia, forte: true, ped: true }));
  }
  function modalDemanda(id) {
    const d = id ? S.demandas.find(x => x.id === id) : null, freq = d ? d.freq : "uma";
    const pill = (v, l) => `<label class="pill"><input type="radio" name="freq" value="${v}" ${freq === v ? "checked" : ""}/><span>${l}</span></label>`;
    const box = (v, html) => `<div class="freq-box" data-freq-box="${v}" ${freq === v ? "" : "hidden"}>${html}</div>`;
    abrirModal(form("demanda", `${d ? `<input type="hidden" name="id" value="${d.id}"/>` : ""}
      <label>O que a equipe precisa fazer<input name="texto" required maxlength="160" value="${d ? esc(d.texto) : ""}" placeholder="Ex.: enviar relatório de lâminas para o laboratório"/></label>
      <div class="campo"><span class="rot">Quando</span><div class="pills freq">${pill("uma", "Só uma vez")}${pill("dia", "Todo dia")}${pill("semana", "Toda semana")}${pill("mes", "Todo mês")}</div></div>
      ${box("uma", `<label>A partir de<input type="date" name="data" value="${d && d.data ? d.data : ymd(new Date())}"/></label><p class="dica-f">Fica na lista até a equipe marcar como feito.</p>`)}
      ${box("dia", `<p class="dica-f">Aparece todos os dias úteis, de segunda a sexta.</p>`)}
      ${box("semana", `<div class="campo"><span class="rot">Em quais dias</span><div class="dias-sem">${[1, 2, 3, 4, 5].map(n => `<label><input type="checkbox" name="dias" value="${n}" ${d && (d.dias || []).includes(n) ? "checked" : ""}/><span>${DIAS_CURTO[n]}</span></label>`).join("")}</div></div>`)}
      ${box("mes", `<label>Dia do mês<input type="number" name="dia_mes" min="1" max="31" value="${d && d.dia_mes ? d.dia_mes : new Date().getDate()}"/></label><p class="dica-f">Se cair no fim de semana, aparece no próximo dia útil.</p>`)}
      ${d ? `<div class="dem-acts"><button type="button" class="btn" data-action="demPausa" data-id="${d.id}">${d.ativa === false ? "Ativar de novo" : "Pausar"}</button><button type="button" class="btn ghost perigo" data-action="demExcluir" data-id="${d.id}">${ic("x", "sm")}Excluir</button></div>` : ""}`,
      d ? "Salvar" : "Enviar para a equipe"), "sheet", d ? "Editar pedido" : "Pedido para a equipe");
  }
  function vDemandas() {
    const hoje = new Date(), dia = ymd(hoje), hojeIds = new Set(demandasDoDia(hoje).map(x => x.chave));
    const arr = [...S.demandas].sort((a, b) => (a.ativa === false) - (b.ativa === false) || (b.criado_em || "").localeCompare(a.criado_em || ""));
    const st = d => {
      const k = "dem:" + d.id, f = S.rotina.filter(r => r.chave === k && r.feito_em).sort((a, b) => b.feito_em.localeCompare(a.feito_em))[0];
      if (d.ativa === false) return `<span class="tag">pausado</span>`;
      if (f && (f.dia === dia || d.freq === "uma")) return `<span class="tag ok">✓ feito ${quandoCurto(f.feito_em)}${f.feito_por ? " · " + esc(primeiroNome(f.feito_por)) : ""}</span>`;
      if (hojeIds.has(k)) return `<span class="tag soon">para hoje</span>`;
      return "";
    };
    const linhaD = d => `<button class="dem ${d.ativa === false ? "pausado" : ""}" data-action="demanda" data-id="${d.id}"><span class="bol">${ic(d.freq === "uma" ? "check" : "reabrir", "sm")}</span>
      <span class="dem-mid"><b>${esc(d.texto)}</b><span>${freqTxt(d)}</span></span>${st(d)}</button>`;
    return `<div class="narrow"><p class="expl">Pedidos da Dra. para a equipe. Eles aparecem na <b>Rotina do dia</b> da secretária no dia certo. Toque num pedido para mudar, pausar ou excluir.</p>
      <div class="page-acts"><button class="btn pri" data-action="demanda">${ic("send", "sm")}Novo pedido</button></div>
      ${arr.length ? `<div class="rt-g">${arr.map(linhaD).join("")}</div>` : `<div class="group">${vazio("Nenhum pedido ainda", "<span>Crie um pedido e ele aparece na rotina da equipe.</span>", "send", false)}</div>`}</div>`;
  }
  // no editar, o destaque do pagamento acompanha a escolha
  document.addEventListener("change", e => { const fe = e.target.closest && e.target.closest("form[data-form=envio]"); if (fe && e.target.name === "opc") pintarEnvio(fe); });
  document.addEventListener("change", e => {
    if (!e.target.matches("[data-pag-sel]")) return;
    const b = $("[data-pag-banner]"); if (!b) return; const v = e.target.value, ok = v === "pago";
    const ok2 = ok || v === "acomp"; b.classList.toggle("ok", ok2); b.innerHTML = `${ic(ok2 ? "check" : "pag", "sm")}<b>${v === "acomp" ? "Só a lâmina · não vai para Agendar" : ok ? "Pagamento ok" : PAG[v]}</b>`;
  });
  // mostrar só o bloco da frequência escolhida
  document.addEventListener("change", e => {
    if (e.target.name !== "freq") return;
    document.querySelectorAll("[data-freq-box]").forEach(b => b.hidden = b.dataset.freqBox !== e.target.value);
  });

  /* ---------- Relatório de consultas (agenda do DS em PDF) ---------- */
  // Do PDF só guardamos data, hora, tipo, status e se é a 1ª consulta. Nome e observação da paciente não são lidos.
  const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const UNID_RE = [["Barra", /barra/i], ["Botafogo", /botafogo/i], ["Tijuca", /tijuca/i], ["Niterói", /niter[oó]i/i], ["Online", /online/i]];
  const unidadeBase = d => { const v = CFG.agendaSemana[new Date(d + "T12:00").getDay()] || ""; return v.replace(/\s*\(.*\)/, "") || "Outro"; };
  async function lerAgendaPDF(buf) {
    if (!window.pdfjsLib) await carregarScript("vendor/pdfjs/pdf.min.js");
    pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdfjs/pdf.worker.min.js";
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise, out = [];
    for (let pn = 1; pn <= pdf.numPages; pn++) {
      const tc = await (await pdf.getPage(pn)).getTextContent();
      const it = tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5] }));
      const H = k => it.find(i => norm(i.s).startsWith(k)), Eq = k => it.find(i => norm(i.s) === k);
      const cab = [["medico", H("medico")], ["paciente", H("paciente")], ["data", H("data e")], ["agendado", H("agendado")], ["tipo", Eq("tipo")], ["tipos", Eq("tipos")], ["convenio", H("convenio")], ["status", H("status")], ["primeiro", H("primeiro")], ["obs", Eq("obs")]].filter(c => c[1]);
      if (cab.length < 6) continue;
      const yCab = Math.min(...cab.map(c => c[1].y)), cols = cab.map(([k, i]) => ({ k, x: i.x })).sort((a, b) => a.x - b.x);
      const colDe = x => { let c = cols[0].k; for (const k of cols) if (x >= k.x - 3) c = k.k; return c; };
      const fim = (it.find(i => /^valor total/i.test(i.s)) || { y: -1 }).y;
      const corpo = it.filter(i => i.y < yCab - 4 && i.y > fim + 2).map(i => ({ ...i, c: colDe(i.x) }));
      const anc = corpo.filter(i => i.c === "data" && /^\d{2}\/\d{2}\/\d{4}$/.test(i.s)).sort((a, b) => b.y - a.y);
      anc.forEach((a, k) => {
        const topo = a.y + 3, base = k + 1 < anc.length ? anc[k + 1].y + 3 : -Infinity;
        const da = corpo.filter(i => i.y <= topo && i.y > base).sort((p, q) => q.y - p.y || p.x - q.x);
        const col = c => da.filter(i => i.c === c).map(i => i.s).join(" ").replace(/\s+/g, " ").trim();
        const dt = col("data").match(/(\d{2})\/(\d{2})\/(\d{4})\s*(\d{2}):(\d{2})/), ag = col("agendado").match(/(\d{2})\/(\d{2})\/(\d{4})\s*(\d{2}):(\d{2})/);
        if (!dt) return;
        const tipo = col("tipo");
        out.push({ data: `${dt[3]}-${dt[2]}-${dt[1]}`, hora: `${dt[4]}:${dt[5]}`, agendado_em: ag ? new Date(`${ag[3]}-${ag[2]}-${ag[1]}T${ag[4]}:${ag[5]}`).toISOString() : null,
          tipo, status: col("status") || null, primeiro: /^sim/i.test(col("primeiro")), obs: /bloqueio/i.test(tipo) ? (col("obs") || null) : null,
          paciente: /bloqueio/i.test(tipo) ? null : (col("paciente") || null) });
      });
    }
    // unidade: pelo dia da semana; um bloqueio do dia que cite outra unidade (ex.: "Excepcionalmente na BARRA") manda
    const troca = {}; out.filter(r => r.obs).forEach(r => { const u = UNID_RE.find(([, re]) => re.test(r.obs)); if (u) troca[r.data] = u[0]; });
    out.forEach(r => r.unidade = troca[r.data] || unidadeBase(r.data));
    // liga cada nome à paciente já cadastrada (para abrir a ficha e o WhatsApp); homônimas ficam sem ligação
    const porNome = new Map(); S.pacientes.forEach(p => { const k = norm(p.nome); porNome.set(k, porNome.has(k) ? null : p.id); });
    out.forEach(r => { r.paciente_id = r.paciente ? (porNome.get(norm(r.paciente)) || null) : null; });
    return out;
  }
  async function lerRelatorioArquivo(f) {
    if (!/\.pdf$/i.test(f.name)) { toast("Escolha o PDF do relatório de agenda do DS"); return; }
    toast("Lendo o relatório…");
    try { const linhas = await lerAgendaPDF(await f.arrayBuffer()); if (!linhas.length) throw new Error("não achei a tabela da agenda neste PDF");
      S.relPrev = { arquivo: f.name, linhas }; render(true); }
    catch (e) { toast("⚠️ Não consegui ler: " + e.message); }
  }
  async function confirmarRelatorio() {
    const P = S.relPrev; if (!P) return;
    const datas = P.linhas.map(r => r.data).sort(), de = datas[0], ate = datas[datas.length - 1];
    await acao(async () => {
      for (const r of S.agenda.filter(x => x.data >= de && x.data <= ate)) await DB.excluir("agenda", r.id); // reimportar o mesmo período substitui, nunca duplica
      for (let i = 0; i < P.linhas.length; i += 200) await DB.inserir("agenda", P.linhas.slice(i, i + 200).map(r => ({ ...r, arquivo: P.arquivo })));
      S.relPrev = null; S.relMes = de.slice(0, 7);
    }, `✓ Relatório de ${fmtData(de)} a ${fmtData(ate)} importado`);
  }
  // Toque num número ou barra do relatório: mostra quem são as pacientes
  function modalRelVer(f) {
    const at = S.agenda.filter(r => r.data.startsWith(S.relMes) && !/bloqueio/i.test(r.tipo || ""));
    const [k, ...resto] = String(f).split(":"), v = resto.join(":");
    const F = { todos: [() => true, "Todos os agendamentos"], ok: [r => /finaliz/i.test(r.status || ""), "Atendidas"], faltas: [r => /faltou/i.test(r.status || ""), "Faltaram"],
      novas: [r => r.primeiro, "Primeira consulta"], retornos: [r => /retorno/i.test(r.tipo || ""), "Retornos"] };
    let filtro, titulo;
    if (F[k]) [filtro, titulo] = F[k];
    else if (k === "un") { filtro = r => r.unidade === v; titulo = v; }
    else if (k === "ds") { filtro = r => new Date(r.data + "T12:00").getDay() === +v; titulo = DIAS[+v][0].toUpperCase() + DIAS[+v].slice(1) + "s"; }
    else if (k === "h") { filtro = r => (r.hora || "").slice(0, 2) + "h" === v; titulo = "Às " + v; }
    else if (k === "per") { const [de, ate, nome] = v.split("|"); filtro = r => r.data >= de && r.data <= ate; titulo = nome; }
    else return;
    const arr = at.filter(filtro).sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora));
    const falta = k === "faltas";
    const tag = st => /faltou/i.test(st || "") ? `<span class="tag late">faltou</span>` : /finaliz/i.test(st || "") ? `<span class="tag ok">atendida</span>` : st ? `<span class="tag">${esc(st.toLowerCase())}</span>` : "";
    const linhaR = r => { const p = r.paciente_id && S.pacientes.find(x => x.id === r.paciente_id), nome = p ? p.nome : r.paciente || "(sem nome)", dt = new Date(r.data + "T12:00");
      const quando = `${DIAS[dt.getDay()].slice(0, 3)} ${ddmm(dt)} · ${r.hora || ""}${r.unidade ? " · " + esc(r.unidade) : ""}`;
      const msgF = p ? `Olá, ${primeiroNome(p.nome)}! Sentimos sua falta na consulta de ${ddmm(dt)}. Quer remarcar? Posso ver um horário para você.` : "";
      return `<div class="row ${p ? "clk" : ""}" ${p ? `data-action="ficha" data-id="${p.id}"` : ""}>${av(nome)}<div class="mid"><span class="nm">${esc(nome)}</span><div class="st"><span>${quando}</span>${r.primeiro ? `<span class="tag novo">1ª consulta</span>` : ""}${/retorno/i.test(r.tipo || "") ? `<span class="tag">retorno</span>` : ""}${tag(r.status)}</div></div>
        ${p && falta && temTel(p) ? `<div class="acts">${waBtn(p, msgF)}</div>` : ""}</div>`; };
    const semNome = arr.length && !arr.some(r => r.paciente);
    abrirModal(`<div class="sh-b">${semNome ? `<div class="info">${ic("users", "sm")}<span>Este mês foi importado antes de o app guardar os nomes. Importe o PDF de novo para ver quem são.</span></div>` : ""}
      ${falta && arr.length ? `<p class="dica-f" style="margin:0 2px 10px">Toque no WhatsApp para chamar a paciente e oferecer remarcar.</p>` : ""}
      <div class="group">${arr.map(linhaR).join("") || vazio("Ninguém aqui", "", "users", false)}</div></div>`, "sheet", `${esc(titulo)} · ${arr.length}`);
  }
  /* ---------- Ponto (registro de jornada da equipe) ---------- */
  const PONTO_T = [["entrada", "Entrada"], ["saida_almoco", "Saída almoço"], ["volta_almoco", "Volta almoço"], ["saida", "Saída"]];
  const FOLGAS = ["Folga", "Feriado", "Férias", "Atestado", "Falta abonada"];
  const DIAS_C = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  const JORNADA_PADRAO = { 1: 480, 2: 480, 3: 480, 4: 480, 5: 480 };
  const jornadaCfg = () => { const c = (S.ponto_config || [])[0]; return c && c.minutos ? c.minutos : JORNADA_PADRAO; };
  // Feriados do Rio de Janeiro (nacionais, estaduais e municipais), calculados para qualquer ano
  function pascoa(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1; return new Date(y, mes - 1, dia, 12); }
  const FERIADOS_CACHE = {};
  function feriadosRJ(y) {
    if (FERIADOS_CACHE[y]) return FERIADOS_CACHE[y];
    const o = {}, fx = { "01-01": "Confraternização Universal", "01-20": "São Sebastião", "04-21": "Tiradentes", "04-23": "São Jorge", "05-01": "Dia do Trabalho", "09-07": "Independência", "10-12": "Nossa Senhora Aparecida", "11-02": "Finados", "11-15": "Proclamação da República", "11-20": "Consciência Negra", "12-25": "Natal" };
    Object.entries(fx).forEach(([md, n]) => { o[`${y}-${md}`] = n; });
    const p = pascoa(y), rel = (n, nome) => { o[ymd(maisDias(p, n))] = nome; };
    rel(-48, "Carnaval (segunda)"); rel(-47, "Carnaval (terça)"); rel(-2, "Sexta-feira Santa"); rel(60, "Corpus Christi");
    return (FERIADOS_CACHE[y] = o);
  }
  const feriadoRJ = d => feriadosRJ(+d.slice(0, 4))[d] || null;
  const jornadaMin = d => feriadoRJ(d) ? 0 : +(jornadaCfg()[new Date(d + "T12:00").getDay()] || 0);
  const pontoDe = dia => (S.ponto || []).filter(r => r.dia === dia);
  const marcas = dia => { const o = {}; pontoDe(dia).forEach(r => { o[r.tipo] = r; }); return o; };
  const hm = iso => iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
  const fmtMin = m => { const s = m < 0 ? "-" : "", a = Math.abs(Math.round(m)); return `${s}${Math.floor(a / 60)}h${String(a % 60).padStart(2, "0")}`; };
  const fmtSaldo = m => (m > 0 ? "+" : "") + fmtMin(m);
  // minutos trabalhados no dia; com "agora", conta o período que ainda está aberto (só hoje)
  function trabalhado(dia, agora) {
    const m = marcas(dia), t = k => m[k] ? new Date(m[k].hora).getTime() : null;
    const per = (a, b) => a && b && b > a ? (b - a) / 60000 : 0;
    const ent = t("entrada"), sa = t("saida_almoco"), va = t("volta_almoco"), sai = t("saida");
    let min = 0;
    if (sa) { min += per(ent, sa); min += per(va, sai || (va && agora ? agora : null)); }
    else min += per(ent, sai || (ent && agora ? agora : null));
    return min;
  }
  const folgaDe = dia => (marcas(dia).folga || null);
  // o dia entra no banco de horas quando já passou (ou, se for hoje, quando já bateu a saída)
  function saldoDia(dia) {
    if (folgaDe(dia)) return 0;
    const hoje = ymd(new Date()), ini = inicioPonto();
    if (!ini || dia < ini) return null; // antes de começar a usar o ponto não conta
    if (dia > hoje) return null;
    if (dia === hoje && !marcas(dia).saida) return null;
    return trabalhado(dia) - jornadaMin(dia);
  }
  const inicioPonto = () => (S.ponto || []).map(r => r.dia).sort()[0] || null;
  function diasEntre(a, b) { const out = []; let x = new Date(a + "T12:00"); const fim = new Date(b + "T12:00"); while (x <= fim) { out.push(ymd(x)); x = maisDias(x, 1); } return out; }
  function bancoHoras(ate) {
    const ini = inicioPonto(); if (!ini) return 0;
    return diasEntre(ini, ate || ymd(new Date())).reduce((s, d) => s + (saldoDia(d) || 0), 0);
  }
  const proximaMarca = dia => folgaDe(dia) ? null : PONTO_T.find(([k]) => !marcas(dia)[k]) || null;
  const mesRef = () => { S.pontoMes = S.pontoMes || ymd(new Date()).slice(0, 7); return S.pontoMes; };
  const diasDoMes = ym => { const [y, m] = ym.split("-").map(Number), n = new Date(y, m, 0).getDate(); return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`); };
  const nomeMes = ym => { const s = new Date(ym + "-15T12:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" }); return s.charAt(0).toUpperCase() + s.slice(1); };
  function resumoMes(ym) {
    const hoje = ymd(new Date()), dias = diasDoMes(ym).filter(d => d <= hoje);
    const trab = dias.reduce((s, d) => s + trabalhado(d), 0), prev = dias.filter(d => saldoDia(d) != null && !folgaDe(d)).reduce((s, d) => s + jornadaMin(d), 0);
    return { trab, prev, saldo: dias.reduce((s, d) => s + (saldoDia(d) || 0), 0) };
  }
  const jornadaTxt = () => { const c = jornadaCfg(), ds = [1, 2, 3, 4, 5, 6, 0].filter(d => +c[d]);
    const iguais = ds.length && ds.every(d => +c[d] === +c[ds[0]]);
    const seq = ds.join() === "1,2,3,4,5" ? "seg a sex" : ds.join() === "1,2,3,4,5,6" ? "seg a sáb" : ds.map(d => DIAS_C[d]).join(", ");
    return iguais ? `${fmtMin(+c[ds[0]])} por dia · ${seq}` : ds.map(d => `${DIAS_C[d]} ${fmtMin(+c[d])}`).join(" · "); };

  // cartão no Hoje (equipe): bate o ponto sem sair da tela
  function cartaoPonto() {
    if (ehDra() || ehContador()) return "";
    const dia = ymd(new Date()), m = marcas(dia), prox = proximaMarca(dia), f = folgaDe(dia);
    if (!jornadaMin(dia) && !pontoDe(dia).length) return "";
    const feitas = PONTO_T.filter(([k]) => m[k]).map(([k, l]) => `${l.toLowerCase()} ${hm(m[k].hora)}`);
    return `<section class="pt-card ${prox ? "" : "ok"}"><button class="pt-ic" data-action="nav" data-tab="ponto" aria-label="Abrir o ponto">${ic("clock")}</button>
      <button class="pt-tx" data-action="nav" data-tab="ponto"><b>Ponto</b><small>${f ? esc(f.obs || "Folga") + " hoje" : feitas.length ? feitas.join(" · ") : "ainda não bateu hoje"}${prox && feitas.length ? ` · ${fmtMin(trabalhado(dia, Date.now()))} hoje` : ""}</small></button>
      ${prox ? `<button class="btn pri pt-bt" data-action="baterPonto">${ic("check", "sm")}${prox[1]}</button>` : `<span class="pt-fim">${ic("check", "xs")}${f ? "" : fmtMin(trabalhado(dia)) + " · "}dia fechado</span>`}</section>`;
  }

  function vPonto() {
    const hoje = ymd(new Date()), m = marcas(hoje), prox = proximaMarca(hoje), f = folgaDe(hoje), ym = mesRef(), so_ver = ehDra();
    const agora = new Date(), trabHoje = trabalhado(hoje, Date.now()), jHoje = jornadaMin(hoje);
    const pct = jHoje ? Math.min(100, Math.round(100 * trabHoje / jHoje)) : 0;
    const slots = PONTO_T.map(([k, l], i) => { const r = m[k], vez = !f && prox && prox[0] === k;
      return `<button class="pt-slot ${r ? "on" : ""} ${vez ? "vez" : ""}" data-action="pontoDia" data-dia="${hoje}" ${so_ver ? "disabled" : ""}><span class="pt-n">${i + 1}</span><small>${l}</small><b>${r ? hm(r.hora) : "--:--"}</b>${r && r.ajustado ? `<em>ajustado</em>` : ""}</button>`; }).join("");
    const hero = `<section class="pt-hero">
      <div class="pt-top"><div><span class="pt-dia">${(s => s.charAt(0).toUpperCase() + s.slice(1))(agora.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }))}</span><b class="pt-relogio">${hm(agora.toISOString())}</b></div>
        <div class="pt-prog"><svg viewBox="0 0 60 60"><circle class="tr" cx="30" cy="30" r="26"/><circle class="ar" cx="30" cy="30" r="26" style="stroke-dasharray:163.4;stroke-dashoffset:${(163.4 * (1 - pct / 100)).toFixed(1)}"/></svg><span><b>${fmtMin(trabHoje)}</b><small>${jHoje ? "de " + fmtMin(jHoje) : "hoje"}</small></span></div></div>
      ${f ? `<div class="pt-folga">${ic("check", "sm")}<b>${esc(f.obs || "Folga")}</b> hoje · não conta no banco de horas</div>` : feriadoRJ(hoje) ? `<div class="pt-folga">${ic("check", "sm")}<span><b>Feriado · ${esc(feriadoRJ(hoje))}</b> · se trabalhar, as horas entram como extra no banco</span></div>` : ""}
      <div class="pt-slots">${slots}</div>
      ${so_ver ? "" : prox ? `<button class="btn pri big pt-bater" data-action="baterPonto">${ic("clock", "sm")}Bater ${prox[1].toLowerCase()} · ${hm(agora.toISOString())}</button>`
        : `<div class="pt-ok">${ic("check", "sm")}${f ? "Dia de folga registrado" : `Dia fechado · ${fmtMin(trabalhado(hoje))} trabalhadas`}</div>`}
      ${so_ver ? "" : `<button class="lnk pt-corrigir" data-action="pontoDia" data-dia="${hoje}">${ic("edit", "xs")}esqueci de bater / corrigir um horário</button>`}</section>`;

    const banco = bancoHoras(), rm = resumoMes(ym);
    const ini = maisDias(new Date(hoje + "T12:00"), -((new Date().getDay() + 6) % 7)), sem = diasEntre(ymd(ini), hoje);
    const trabSem = sem.reduce((s, d) => s + trabalhado(d, d === hoje ? Date.now() : null), 0);
    const stats = `<div class="pt-stats">
      <div><small>Esta semana</small><b>${fmtMin(trabSem)}</b></div>
      <div><small>${nomeMes(ym).split(" ")[0]}</small><b>${fmtMin(rm.trab)}</b><em>previsto ${fmtMin(rm.prev)}</em></div>
      <div class="${banco < 0 ? "neg" : banco > 0 ? "pos" : ""}"><small>Banco de horas</small><b>${fmtSaldo(banco)}</b><em>${banco > 0 ? "horas a mais" : banco < 0 ? "horas devendo" : "em dia"}</em></div></div>`;

    const linhas = diasDoMes(ym).filter(d => d <= hoje || pontoDe(d).length).reverse().map(d => {
      const mk = marcas(d), fo = folgaDe(d), j = jornadaMin(d), s = saldoDia(d), dt = new Date(d + "T12:00");
      if (!pontoDe(d).length && !j) return feriadoRJ(d) ? `<button class="pt-l fer" data-action="pontoDia" data-dia="${d}" ${so_ver ? "disabled" : ""}><span class="pt-d"><b>${dt.getDate()}</b>${DIAS_C[dt.getDay()]}</span><span class="pt-hs"><span class="pt-tag">Feriado · ${esc(feriadoRJ(d))}</span></span><span class="pt-tot"></span></button>`
        : `<div class="pt-l fds"><span class="pt-d"><b>${dt.getDate()}</b>${DIAS_C[dt.getDay()]}</span><span class="pt-hs">sem expediente</span></div>`;
      const hs = fo ? `<span class="pt-tag">${esc(fo.obs || "Folga")}</span>` : PONTO_T.map(([k]) => `<i class="${mk[k] && mk[k].ajustado ? "aj" : ""}">${mk[k] ? hm(mk[k].hora) : "--:--"}</i>`).join("");
      return `<button class="pt-l ${d === hoje ? "hj" : ""}" data-action="pontoDia" data-dia="${d}" ${so_ver ? "disabled" : ""}><span class="pt-d"><b>${dt.getDate()}</b>${DIAS_C[dt.getDay()]}</span><span class="pt-hs">${hs}</span>
        <span class="pt-tot"><b>${fo || !pontoDe(d).length ? "--" : fmtMin(trabalhado(d, d === hoje ? Date.now() : null))}</b>${s == null ? (d === hoje ? `<small>agora</small>` : "") : `<small class="${s < 0 ? "neg" : s > 0 ? "pos" : ""}">${fmtSaldo(s)}</small>`}</span></button>`; }).join("");
    const mesAtual = ym === hoje.slice(0, 7);
    const mes = `<div class="sec-t">Espelho do mês</div>
      <div class="pt-mesnav"><button class="icon-btn" data-action="pontoMes" data-d="-1" aria-label="Mês anterior">${ic("voltar")}</button><b>${nomeMes(ym)}</b><button class="icon-btn" data-action="pontoMes" data-d="1" aria-label="Próximo mês" ${mesAtual ? "disabled" : ""}>${ic("seta")}</button>
        <span class="sp"></span><button class="btn sm" data-action="pontoPDF">${ic("baixar", "sm")}PDF</button><button class="btn sm" data-action="pontoXLSX">${ic("baixar", "sm")}Planilha</button></div>
      <div class="pt-cab"><span>Dia</span><span class="pt-hs"><i>Entrada</i><i>Almoço</i><i>Volta</i><i>Saída</i></span><span class="pt-tot">Total</span></div>
      <div class="group pt-lista">${linhas || `<div class="pt-l"><span class="pt-hs">Nenhum registro neste mês</span></div>`}</div>
      <p class="expl">Saldo do mês: <b>${fmtSaldo(rm.saldo)}</b> · jornada ${esc(jornadaTxt())} ${so_ver ? "" : `<button class="lnk" data-action="pontoJornada">alterar</button>`}<br>Horários em itálico foram ajustados à mão. Controle interno: não substitui um ponto eletrônico homologado.</p>`;
    return `<div class="narrow ponto">${hero}${stats}${mes}</div>`;
  }

  async function baterPonto() {
    const dia = ymd(new Date()), prox = proximaMarca(dia);
    if (!prox) { toast("O ponto de hoje já está completo."); return; }
    const ult = pontoDe(dia).filter(r => r.tipo !== "folga").map(r => new Date(r.hora)).sort((a, b) => b - a)[0];
    if (ult && Date.now() - ult < 60000) { toast("Você acabou de bater o ponto. Espere um minuto."); return; }
    try {
      const [novo] = await DB.inserir("ponto", [{ dia, tipo: prox[0], hora: nowISO(), ajustado: false }]);
      await carregar(); render(true); try { navigator.vibrate && navigator.vibrate(30); } catch (e) { }
      toast(`✓ ${prox[1]} às ${hm(novo.hora)}`, async () => { await DB.excluir("ponto", novo.id); await carregar(); render(true); toast("↩ Marcação desfeita"); });
    } catch (e) { toast("⚠️ " + e.message); }
  }
  function modalPontoDia(dia) {
    const m = marcas(dia), f = folgaDe(dia), dt = new Date(dia + "T12:00");
    abrirModal(`<form class="sh-form" data-form="pontoDia"><input type="hidden" name="dia" value="${dia}"/><div class="sh-b"><div class="form">
      <p class="expl" style="margin:0">${dt.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })} · ${feriadoRJ(dia) ? `<b>feriado: ${esc(feriadoRJ(dia))}</b> (horas trabalhadas entram como extra)` : `jornada ${fmtMin(jornadaMin(dia))}`}</p>
      <div class="pt-form4">${PONTO_T.map(([k, l]) => `<label>${l}<input type="time" name="${k}" value="${m[k] ? hm(m[k].hora) : ""}"/></label>`).join("")}</div>
      <label>Folga, feriado ou atestado<select name="folga"><option value="">Não · dia normal</option>${FOLGAS.map(x => `<option ${f && f.obs === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      <label>Motivo do ajuste (opcional)<input name="obs" placeholder="ex.: esqueci de bater a volta do almoço"/></label>
      <p class="dica-f">Horário alterado à mão fica marcado como <i>ajustado</i> no espelho. Apague um horário para tirar a marcação.</p>
    </div></div><div class="sh-f"><button class="btn pri big" type="submit">${ic("check", "sm")}Salvar</button></div></form>`, "sheet", "Ponto do dia");
  }
  async function salvarPontoDia(f) {
    const fd = new FormData(f), dia = fd.get("dia"), m = marcas(dia), obs = (fd.get("obs") || "").toString().trim(), folga = fd.get("folga") || "";
    const bt = f.querySelector("[type=submit]"); bt.disabled = true;
    try {
      for (const [k] of PONTO_T) {
        const v = (fd.get(k) || "").toString(), r = m[k];
        if (!v) { if (r) await DB.excluir("ponto", r.id); continue; }
        const hora = new Date(`${dia}T${v}:00`).toISOString();
        if (r && hm(r.hora) === v) continue;
        if (r) await DB.alterar("ponto", r.id, { hora, ajustado: true, obs: obs || r.obs || null });
        else await DB.inserir("ponto", [{ dia, tipo: k, hora, ajustado: true, obs: obs || null }]);
      }
      const fo = m.folga;
      if (folga && !fo) await DB.inserir("ponto", [{ dia, tipo: "folga", hora: new Date(dia + "T12:00").toISOString(), ajustado: true, obs: folga }]);
      else if (folga && fo && fo.obs !== folga) await DB.alterar("ponto", fo.id, { obs: folga });
      else if (!folga && fo) await DB.excluir("ponto", fo.id);
      await carregar(); fecharModal(); render(true); toast("Ponto salvo ✓");
    } catch (er) { toast("⚠️ " + er.message); bt.disabled = false; }
  }
  function modalJornada() {
    const c = jornadaCfg();
    abrirModal(`<form class="sh-form" data-form="pontoJornada"><div class="sh-b"><div class="form">
      <p class="expl" style="margin:0">Horas combinadas por dia (sem contar o almoço). Deixe 0 nos dias sem expediente. É com isso que o banco de horas é calculado.</p>
      <div class="pt-form4 sete">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label>${DIAS_C[d]}<select name="d${d}">${Array.from({ length: 25 }, (_, i) => i * 30).map(v => `<option value="${v}" ${(+c[d] || 0) === v ? "selected" : ""}>${v ? fmtMin(v) : "sem expediente"}</option>`).join("")}</select></label>`).join("")}</div>
    </div></div><div class="sh-f"><button class="btn pri big" type="submit">${ic("check", "sm")}Salvar jornada</button></div></form>`, "sheet", "Jornada de trabalho");
  }
  async function salvarJornada(f) {
    const fd = new FormData(f), minutos = {};
    [0, 1, 2, 3, 4, 5, 6].forEach(d => { const t = +fd.get("d" + d) || 0; if (t) minutos[d] = t; });
    try { const c = (S.ponto_config || [])[0];
      if (c) await DB.alterar("ponto_config", c.id, { minutos }); else await DB.inserir("ponto_config", [{ minutos }]);
      await carregar(); fecharModal(); render(true); toast("Jornada salva ✓");
    } catch (er) { toast("⚠️ " + er.message); }
  }
  function linhasEspelho(ym) {
    return diasDoMes(ym).filter(d => d <= ymd(new Date()) || pontoDe(d).length).map(d => {
      const mk = marcas(d), fo = folgaDe(d), s = saldoDia(d), dt = new Date(d + "T12:00");
      return { d, dia: `${ddmm(dt)} ${DIAS_C[dt.getDay()]}`, h: PONTO_T.map(([k]) => mk[k] ? hm(mk[k].hora) + (mk[k].ajustado ? "*" : "") : ""), fo: fo ? fo.obs || "Folga" : feriadoRJ(d) && !pontoDe(d).length ? "Feriado · " + feriadoRJ(d) : "",
        tot: fo ? "" : trabalhado(d) ? fmtMin(trabalhado(d)) : "", prev: fo || saldoDia(d) == null ? "" : jornadaMin(d) ? fmtMin(jornadaMin(d)) : "", saldo: s == null || (!s && !jornadaMin(d)) ? "" : fmtSaldo(s) };
    });
  }
  async function baixarPontoPDF() {
    try {
      if (!window.jspdf) await carregarScript("vendor/jspdf-2.5.1.umd.min.js");
      if (!window.jspdf.jsPDF.API.autoTable) await carregarScript("vendor/jspdf.plugin.autotable-3.8.2.min.js");
      const ym = mesRef(), doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4" }), W = doc.internal.pageSize.getWidth(), cor = [94, 47, 90], rm = resumoMes(ym);
      doc.setFont("helvetica", "bold"); doc.setFontSize(17); doc.setTextColor(...cor); doc.text(`Espelho de ponto · ${nomeMes(ym)}`, 14, 17);
      doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(100);
      doc.text(`Consultório Dra. Lívia Horovitz · ${S.eu || "Equipe"} · jornada ${jornadaTxt()}`, 14, 23);
      doc.autoTable({ startY: 28, head: [["Dia", "Entrada", "Saída almoço", "Volta almoço", "Saída", "Trabalhado", "Previsto", "Saldo"]],
        body: linhasEspelho(ym).map(l => l.fo ? [l.dia, { content: l.fo, colSpan: 4, styles: { halign: "center", fontStyle: "italic" } }, "", "", ""] : [l.dia, ...l.h, l.tot, l.prev, l.saldo]),
        theme: "grid", styles: { font: "helvetica", fontSize: 9.5, cellPadding: 2, halign: "center", lineColor: [225, 218, 228], lineWidth: .2, textColor: 30 },
        headStyles: { fillColor: cor, textColor: 255, fontStyle: "bold" }, columnStyles: { 0: { halign: "left", fontStyle: "bold" } }, alternateRowStyles: { fillColor: [248, 245, 249] }, margin: { left: 12, right: 12 } });
      let y = doc.lastAutoTable.finalY + 8;
      doc.setFontSize(10.5); doc.setTextColor(30); doc.setFont("helvetica", "bold");
      doc.text(`Trabalhado no mês: ${fmtMin(rm.trab)}   ·   Previsto: ${fmtMin(rm.prev)}   ·   Saldo do mês: ${fmtSaldo(rm.saldo)}   ·   Banco de horas: ${fmtSaldo(bancoHoras(diasDoMes(ym).pop()))}`, 14, y);
      doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(120); y += 6;
      doc.text("* horário ajustado manualmente. Controle interno de jornada.", 14, y); y += 22;
      doc.setDrawColor(150); doc.line(14, y, 92, y); doc.line(W - 92, y, W - 14, y); doc.setFontSize(9); doc.setTextColor(80);
      doc.text("Colaboradora", 53, y + 5, { align: "center" }); doc.text("Dra. Lívia Horovitz", W - 53, y + 5, { align: "center" });
      doc.save(`ponto-${ym}.pdf`); toast("PDF baixado ✓");
    } catch (e) { toast("⚠️ " + (e.message || "Não deu para gerar o PDF")); }
  }
  async function baixarPontoXLSX() {
    try {
      if (!window.__xlsxEstilo) { await carregarScript("vendor/xlsx-js-style-1.2.0.min.js").catch(() => carregarScript("https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js")); window.__xlsxEstilo = true; }
      const ym = mesRef(), rm = resumoMes(ym), cab = ["Dia", "Entrada", "Saída almoço", "Volta almoço", "Saída", "Folga / Feriado", "Trabalhado", "Previsto", "Saldo"];
      const aoa = [[`Espelho de ponto · ${nomeMes(ym)}`], [`Jornada: ${jornadaTxt()}`], [], cab, ...linhasEspelho(ym).map(l => [l.dia, ...l.h, l.fo, l.tot, l.prev, l.saldo]), [],
        ["Trabalhado no mês", fmtMin(rm.trab)], ["Previsto", fmtMin(rm.prev)], ["Saldo do mês", fmtSaldo(rm.saldo)], ["* horário ajustado manualmente"]];
      const ws = XLSX.utils.aoa_to_sheet(aoa), borda = { style: "thin", color: { rgb: "E1DAE4" } };
      for (let c = 0; c < cab.length; c++) { const r = XLSX.utils.encode_cell({ r: 3, c }); if (ws[r]) ws[r].s = { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "5E2F5A" } }, border: { bottom: borda } }; }
      if (ws.A1) ws.A1.s = { font: { bold: true, sz: 14, color: { rgb: "5E2F5A" } } };
      ws["!cols"] = [14, 10, 13, 13, 10, 16, 12, 11, 10].map(w => ({ wch: w }));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, nomeMes(ym).slice(0, 31));
      XLSX.writeFile(wb, `ponto-${ym}.xlsx`); toast("Planilha baixada ✓");
    } catch (e) { toast("⚠️ " + e.message); }
  }

  function vRelatorio() {
    const P = S.relPrev;
    const subir = `<label class="btn pri rel-subir"><input type="file" id="agendaPdf" accept="application/pdf,.pdf" hidden/>${ic("upload", "sm")}Importar relatório do DS (PDF)</label>`;
    if (P) {
      const at = P.linhas.filter(r => !/bloqueio/i.test(r.tipo)), d = P.linhas.map(r => r.data).sort();
      return `<div class="narrow"><div class="group rel-prev"><div class="rel-prev-in">${ic("graf", "lg")}<b>${esc(P.arquivo)}</b><span>${fmtData(d[0])} a ${fmtData(d[d.length - 1])}</span>
        <div class="rel-prev-n"><span><b>${at.length}</b> agendamentos</span><span><b>${at.filter(r => /finaliz/i.test(r.status || "")).length}</b> atendidos</span><span><b>${P.linhas.length - at.length}</b> bloqueios</span></div>
        <p class="dica-f">Guardamos data, hora, tipo, situação e o nome da paciente. Endereços e observações das pacientes não são salvos.${S.agenda.some(x => x.data >= d[0] && x.data <= d[d.length - 1]) ? " Esse período já tinha sido importado: os dados antigos serão trocados por estes." : ""}</p>
        <div class="rel-prev-bts"><button class="btn" data-action="relCancelar">Cancelar</button><button class="btn pri" data-action="relConfirmar">${ic("check", "sm")}Importar</button></div></div></div></div>`;
    }
    const meses = [...new Set(S.agenda.map(r => r.data.slice(0, 7)))].sort().reverse();
    if (!meses.length) return `<div class="narrow"><div class="group">${vazio("Nenhum relatório ainda", `<span>No DS, gere o relatório da agenda do mês e salve em PDF. Depois toque no botão abaixo.</span>`, "graf", false)}</div><div class="page-acts" style="justify-content:center">${subir}</div></div>`;
    if (!meses.includes(S.relMes)) S.relMes = meses[0];
    const [ano, mm] = S.relMes.split("-").map(Number);
    const doMes = S.agenda.filter(r => r.data.startsWith(S.relMes)), at = doMes.filter(r => !/bloqueio/i.test(r.tipo || ""));
    const ok = at.filter(r => /finaliz/i.test(r.status || "")), faltas = at.filter(r => /faltou/i.test(r.status || ""));
    const novas = at.filter(r => r.primeiro).length, retornos = at.filter(r => /retorno/i.test(r.tipo || "")).length;
    const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
    const conta = (arr, f) => arr.reduce((m, r) => { const k = f(r); m[k] = (m[k] || 0) + 1; return m; }, {});
    // barras horizontais: uma cor, a maior em destaque, rótulo e número sempre escritos (cor nunca é a única informação)
    const barras = (pares, total) => { const max = Math.max(1, ...pares.map(p => p[1]));
      return `<div class="rb">${pares.map(([l, n, sub, f]) => `<button class="rb-l ${n === max && n > 0 ? "maior" : ""}" ${n ? `data-action="relVer" data-f="${esc(f || "")}"` : "disabled"}><span class="rb-n">${esc(l)}${sub ? `<small>${sub}</small>` : ""}</span><span class="rb-t"><i style="width:${(100 * n / max).toFixed(1)}%"></i></span><b>${n}</b><em>${pct(n, total)}%</em></button>`).join("")}</div>`; };
    const porUn = Object.entries(conta(at, r => r.unidade || "Outro")).sort((a, b) => b[1] - a[1]);
    const ds = conta(at, r => new Date(r.data + "T12:00").getDay());
    const porDia = [1, 2, 3, 4, 5].map(n => [DIAS[n][0].toUpperCase() + DIAS[n].slice(1), ds[n] || 0, CFG.agendaSemana[n] ? CFG.agendaSemana[n].replace(/\s*\(.*\)/, "") : "", "ds:" + n]);
    // semanas do mês (segunda a domingo)
    const semanas = []; const primeiro = new Date(ano, mm - 1, 1), ultimo = new Date(ano, mm, 0);
    for (let x = maisDias(primeiro, -((primeiro.getDay() + 6) % 7)); x <= ultimo; x = maisDias(x, 7)) {
      const ini = x < primeiro ? primeiro : x, fimS = maisDias(x, 6) > ultimo ? ultimo : maisDias(x, 6);
      semanas.push([`Semana ${semanas.length + 1}`, at.filter(r => r.data >= ymd(ini) && r.data <= ymd(fimS)).length, `${ddmm(ini)} a ${ddmm(fimS)}`, `per:${ymd(ini)}|${ymd(fimS)}|Semana ${semanas.length + 1} (${ddmm(ini)} a ${ddmm(fimS)})`]);
    }
    const topSem = semanas.reduce((m, s2) => s2[1] > m[1] ? s2 : m, ["", -1]), topUn = porUn[0] || ["", 0], topDs = porDia.reduce((m, s2) => s2[1] > m[1] ? s2 : m, ["", -1]);
    // dia a dia (colunas)
    const nDias = ultimo.getDate(), cd = conta(at, r => +r.data.slice(8)), maxD = Math.max(1, ...Object.values(cd));
    const blq = doMes.filter(r => /bloqueio/i.test(r.tipo || "") && r.obs);
    const dias = Array.from({ length: nDias }, (_, i) => { const dd = i + 1, n = cd[dd] || 0, dt = new Date(ano, mm - 1, dd), fds = !util(dt), b = blq.find(r => +r.data.slice(8) === dd);
      return `<button class="rd ${fds ? "fds" : ""} ${n === maxD && n > 0 ? "maior" : ""}" ${n ? `data-action="relVer" data-f="per:${ymd(dt)}|${ymd(dt)}|${ddmm(dt)}"` : "disabled"} title="${dd}/${String(mm).padStart(2, "0")}: ${n} ${plural(n, "agendamento", "agendamentos")}${b ? " · " + esc(b.obs) : ""}"><span class="rd-n">${n || ""}</span><span class="rd-b" style="height:${(100 * n / maxD).toFixed(1)}%"></span><span class="rd-d">${dd}</span>${b ? `<i class="rd-x" aria-hidden="true"></i>` : ""}</button>`; }).join("");
    const ant = at.filter(r => r.agendado_em).map(r => (new Date(r.data + "T" + (r.hora || "12:00")) - new Date(r.agendado_em)) / D).filter(x => x >= 0);
    const mediaAnt = ant.length ? Math.round(ant.reduce((a, b) => a + b, 0) / ant.length) : null;
    const horas = Object.entries(conta(at, r => (r.hora || "").slice(0, 2) + "h")).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const kpi = (n, l, sub, cls = "", f = "") => f && n ? `<button class="rk ${cls}" data-action="relVer" data-f="${f}"><b>${n}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ""}<i class="rk-ver">ver ${ic("seta", "xs")}</i></button>` : `<div class="rk ${cls}"><b>${n}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ""}</div>`;
    const blqUnicos = [...new Map(blq.map(r => [r.data + r.obs, r])).values()];
    return `<div class="narrow rel">
      <div class="chips-f rel-top">${meses.map(m => `<button class="cf ${m === S.relMes ? "on" : ""}" data-action="relMes" data-v="${m}">${MESES[+m.slice(5) - 1].slice(0, 3)}/${m.slice(2, 4)}</button>`).join("")}</div>
      <h2 class="rel-h">${MESES[mm - 1][0].toUpperCase() + MESES[mm - 1].slice(1)} de ${ano}</h2>
      <div class="rel-dest">
        <div><span>Semana que mais bombou</span><b>${topSem[1] > 0 ? `${topSem[0]} · ${topSem[1]}` : "—"}</b><small>${topSem[2] || ""}</small></div>
        <div><span>Unidade que mais atendeu</span><b>${topUn[1] ? `${esc(topUn[0])} · ${topUn[1]}` : "—"}</b><small>${topUn[1] ? pct(topUn[1], at.length) + "% do mês" : ""}</small></div>
        <div><span>Dia da semana mais cheio</span><b>${topDs[1] > 0 ? `${topDs[0]} · ${topDs[1]}` : "—"}</b><small>${topDs[2] || ""}</small></div>
      </div>
      <div class="rks">${kpi(at.length, "agendamentos", "", "", "todos")}${kpi(ok.length, "atendidos", pct(ok.length, at.length) + "%", "", "ok")}${kpi(faltas.length, "faltas", pct(faltas.length, at.length) + "%", faltas.length ? "alerta" : "", "faltas")}${kpi(novas, "primeira consulta", pct(novas, at.length) + "%", "", "novas")}${kpi(retornos, "retornos", "", "", "retornos")}${kpi(mediaAnt == null ? "—" : mediaAnt + "d", "antecedência média", "entre marcar e consultar")}</div>
      ${at.some(r => r.paciente) ? "" : `<div class="info">${ic("users", "sm")}<span>Este mês foi importado antes de o app guardar os nomes. Importe o PDF deste mês de novo para tocar nos números e ver quem são as pacientes.</span></div>`}
      ${secT("Dia a dia")}<div class="group rel-card"><div class="rdias" role="img" aria-label="Agendamentos por dia do mês">${dias}</div><p class="dica-f">Dias com marca vermelha tiveram bloqueio (feriado, cirurgia…). Fim de semana em cinza.</p></div>
      ${secT("Por semana")}<div class="group rel-card">${barras(semanas, at.length)}</div>
      ${secT("Por unidade")}<div class="group rel-card">${barras(porUn.map(([u, n]) => [u, n, "", "un:" + u]), at.length)}<p class="dica-f">A unidade vem do dia da semana (seg Online, ter Tijuca, qua Barra, qui Botafogo, sex Niterói). Quando um bloqueio do dia cita outra unidade (ex.: "Excepcionalmente na Barra"), vale a do bloqueio.</p></div>
      ${secT("Por dia da semana")}<div class="group rel-card">${barras(porDia, at.length)}</div>
      ${horas.length ? secT("Horários mais procurados") + `<div class="group rel-card rel-horas">${horas.map(([h, n], i) => `<button data-action="relVer" data-f="h:${h}"><b>${h}</b><span>${n} ${plural(n, "agendamento", "agendamentos")}</span>${i === 0 ? `<em>o mais cheio</em>` : ""}</button>`).join("")}</div>` : ""}
      ${blqUnicos.length ? secT("Bloqueios do mês") + `<div class="group rel-card rel-blq">${blqUnicos.map(r => `<div><b>${ddmm(new Date(r.data + "T12:00"))}</b><span>${esc(r.obs)}</span></div>`).join("")}</div>` : ""}
      <div class="page-acts rel-acts">${subir}<button class="btn" data-action="relImprimir">${ic("baixar", "sm")}Salvar em PDF</button></div>
    </div>`;
  }

  /* ================= Notas fiscais (equipe pede · contador emite) ================= */
  const NF_PROC = ["Consulta Ginecológica", "Consulta Ginecológica (Telemedicina)", "Consulta Ginecológica + Disponibilização de kit Coleta", "Consulta Ginecológica (Exame Microscópico do Conteúdo Vaginal)",
    "Consulta Ginecológica (Acompanhamento Ginecológico com Avaliação Microscópica do Conteúdo Vaginal)", "Análise Microscópica do Conteúdo Vaginal", "Sinal para Agendamento de Consulta"];
  const NF_FIXO = { codigo: "04.01.01 / 001", nbs: "1.2301.22.00", local: "Rio de Janeiro / RJ", prestador: "Horovitz Strougo Serviços Médicos Ltda · CNPJ 40.018.416/0001-51" };
  const fmtCPF = v => { const c = so(v); return c.length === 11 ? c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : (v || ""); };
  const fmtTelNF = v => { let t = so(v); if (t.length >= 12 && t.startsWith("55")) t = t.slice(2); return t.length === 11 ? t.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3") : t.length === 10 ? t.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3") : (v || ""); };
  const reaisNF = n => n == null || n === "" ? "" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  // valor da nota = consulta + kit coleta (como na planilha: 690 + 250 = 940)
  const kitNF = n => /kit/i.test(n.procedimento || "") && Number(n.valor_kit) > 0;
  const totalNF = n => n.valor == null || n.valor === "" ? n.valor : Number(n.valor) + (kitNF(n) ? Number(n.valor_kit) : 0);
  const dataBR = d => d ? new Date(d + (String(d).length === 10 ? "T12:00" : "")).toLocaleDateString("pt-BR") : "";
  // o que falta para a nota poder ir para o contador
  // endereço: o relatório novo do DS só traz a cidade, então basta a cidade (CEP, rua etc. vão junto quando tiver)
  // análise da lâmina não tem consulta: a data (quando tem) é a do pagamento, e não é obrigatória para o contador emitir
  const ehAnaliseNF = n => /^an[áa]lise/i.test(n.procedimento || "");
  const faltaNF = n => [[so(n.cpf).length === 11, "CPF"], [!!n.cidade, "cidade"], [!!n.data_consulta || ehAnaliseNF(n), "data da consulta"], [n.valor != null && n.valor !== "", "valor"],
    [!n.pagador_nome || so(n.pagador_cpf).length === 11, "CPF de quem pagou"]].filter(x => !x[0]).map(x => x[1]);
  const nfFaltam = () => S.notas.filter(n => n.status === "pendente" && faltaNF(n).length).sort((a, b) => (a.pedida_em || "").localeCompare(b.pedida_em || ""));
  const nfPendentes = () => S.notas.filter(n => n.status === "pendente" && !faltaNF(n).length).sort((a, b) => (a.pedida_em || "").localeCompare(b.pedida_em || ""));
  // notas a partir de outubro/2026 são o "dia a dia"; as anteriores ficam separadas
  const NF_CORTE = "2026-10-01";
  const refNF = n => n.data_consulta || n.competencia || (n.pedida_em || "").slice(0, 10);
  const antigaNF = n => refNF(n) < NF_CORTE;
  // prontas para emitir: as do dia a dia (de outubro em diante) e as antigas, que ficam numa aba separada (para todos)
  const nfPendRec = () => nfPendentes().filter(n => !antigaNF(n)), nfPendAnt = () => nfPendentes().filter(antigaNF);
  const atrasadaNF = n => prazoNF(n) < Date.now();
  // o que a paciente precisa mandar (CPF, endereço, CPF de quem pagou)
  function pedidoPaciente(n) {
    const f = faltaNF(n), out = [];
    if (f.includes("CPF")) out.push("CPF");
    [["CEP", "CEP"], ["rua", "Rua"], ["número", "Número da casa (ou do prédio)"], ["bairro", "Bairro"], ["cidade", "Cidade"], ["UF", "Estado"]].forEach(([k, t]) => { if (f.includes(k)) out.push(t); });
    if (f.includes("CPF de quem pagou")) out.push(`CPF de ${n.pagador_nome} (quem fez o pagamento)`);
    return [...out, ...extrasNF(n)];
  }
  // não seguram a nota, mas a equipe cobra junto: e-mail e data de nascimento (da nota ou da ficha)
  // não seguram a nota (ela já vai para o contador), mas continuam sendo cobradas da paciente: e-mail, nascimento e o resto do endereço
  const extrasNF = n => { const p = (n.paciente_id && pac(n.paciente_id)) || {}, v = k => n[k] || p[k];
    return [[v("email"), "E-mail"], [v("nascimento"), "Data de nascimento"], [so(v("cep")).length === 8, "CEP"], [v("rua"), "Rua"], [v("numero"), "Número da casa (ou do prédio)"], [v("bairro"), "Bairro"], [v("uf"), "Estado"]].filter(x => !x[0]).map(x => x[1]); };
  // pagou (sinal/consulta) mas ainda não tem data: espera a lâmina chegar para agendar
  const nfSemData = () => S.notas.filter(n => n.status === "pendente" && !n.data_consulta && !ehAnaliseNF(n)).sort((a, b) => (a.pedida_em || "").localeCompare(b.pedida_em || ""));
  // só falta a data da consulta: não é coisa para cobrar da paciente
  const soFaltaData = n => { const f = faltaNF(n); return f.length === 1 && f[0] === "data da consulta"; };
  // já foram para o contador, mas ainda tem e-mail ou data de nascimento para cobrar
  const nfSoCobrar = () => nfPendentes().filter(n => extrasNF(n).length);
  const telNF = n => n.telefone || ((n.paciente_id && pac(n.paciente_id)) || {}).telefone || "";
  function msgCobrarNF(n) {
    const todas = S.notas.filter(x => x.status === "pendente" && pedidoPaciente(x).length).filter(x => x.id === n.id || (n.paciente_id ? x.paciente_id === n.paciente_id : norm(x.nome) === norm(n.nome)));
    const ORD = ["CPF", "Data de nascimento", "E-mail", "CEP", "Rua", "Número da casa (ou do prédio)", "Bairro", "Cidade", "Estado"], itens = [...new Set(todas.flatMap(pedidoPaciente))].sort((a, b) => (ORD.indexOf(a) + 1 || 99) - (ORD.indexOf(b) + 1 || 99));
    // referência em tópicos, da mais antiga para a mais recente: "🔬 Análise da lâmina · 21/07/2026"
    const ref = todas.slice().sort((a, b) => refNF(a).localeCompare(refNF(b))).map(x => `${/an[áa]lise/i.test(x.procedimento) ? "🔬 Análise da lâmina" : /sinal/i.test(x.procedimento) ? "🩺 Sinal da consulta" : "🩺 Consulta"}${x.data_consulta ? " · " + dataBR(x.data_consulta) : ""}`);
    return `Olá, ${primeiroNome(n.nome)}! Tudo bem? 😊\n\nPrecisamos atualizar alguns dados para a emissão da${ref.length > 1 ? "s suas *notas fiscais*" : " sua *nota fiscal*"}:\n\n${itens.map(i => "• " + i).join("\n")}\n\n_${ref.length > 1 ? "Referentes a" : "Referente a"}:_\n${ref.join("\n")}\n\nPode me enviar por aqui? Obrigada! 💜`;
  }
  const abrirWA = h => { if (h.startsWith("whatsapp://")) location.href = h; else window.open(h, "_blank", "noopener"); };
  // paciente sem celular cadastrado: pede o número, guarda na nota (e na ficha, se estiver vazia) e abre o WhatsApp
  // nº da nota sem o "NF" que às vezes já vem gravado ("NF 1697" → "1697"), para não aparecer "NF NF"
  const numNF = v => String(v || "").replace(/^\s*nf\s*[nº°.:-]*\s*/i, "").replace(/\s*\/\s*nf\s*/gi, " / ");
  // mensagem com as notas já emitidas da paciente (número, o que é, data e valor)
  const rotuloNF = p => { p = p || ""; return /^an[áa]lise/i.test(p) ? "Análise de lâmina" : /^sinal/i.test(p) ? "Sinal da consulta" : /telemedicina/i.test(p) ? "Consulta on-line" : /kit/i.test(p) ? "Consulta + kit coleta" : /microsc/i.test(p) ? "Consulta + análise de lâmina" : /^consulta/i.test(p) ? "Consulta ginecológica" : /não informado/i.test(p) ? "Atendimento" : p; };
  const emitidasDaPessoa = n => { const c = so(n.cpf).length === 11 ? so(n.cpf) : "", k = norm(n.nome);
    return S.notas.filter(x => x.status === "emitida" && (x.id === n.id || (n.paciente_id && x.paciente_id === n.paciente_id) || (c && so(x.cpf) === c) || norm(x.nome) === k)).sort((a, b) => refNF(a).localeCompare(refNF(b))); };
  function msgNotasEmit(arr, pend) {
    pend = pend || [];
    arr = [...arr].sort((a, b) => refNF(a).localeCompare(refNF(b)) || (parseInt(numNF(a.numero_nf)) || 0) - (parseInt(numNF(b.numero_nf)) || 0)); // pela data, da mais antiga para a mais nova
    const pns = [...new Set([...arr, ...pend].map(n => norm(primeiroNome(n.nome))))], pn = pns.length === 1 ? primeiroNome((arr[0] || pend[0]).nome) : "";
    const lin = n => `🧾 *NF ${numNF(n.numero_nf) || "—"}*\n${/^an[áa]lise/i.test(n.procedimento || "") ? "🔬 " : ""}_${rotuloNF(n.procedimento)}_${n.data_consulta || totalNF(n) ? "\n" + [n.data_consulta && "📅 " + dataBR(n.data_consulta), totalNF(n) && "💳 " + reaisNF(totalNF(n))].filter(Boolean).join("\n") : ""}`;
    const linP = n => `⏳ ${/^an[áa]lise/i.test(n.procedimento || "") ? "🔬 " : ""}_${rotuloNF(n.procedimento)}_${n.data_consulta || totalNF(n) ? "\n" + [n.data_consulta && "📅 " + dataBR(n.data_consulta), totalNF(n) && "💳 " + reaisNF(totalNF(n))].filter(Boolean).join("\n") : ""}`;
    const pedir = [...new Set(pend.flatMap(pedidoPaciente))], trava = pend.some(n => faltaNF(n).length);
    const blocoP = pend.length ? `${arr.length ? "\n\n" : "\n"}⚠️ *Identificamos ${pend.length === 1 ? "1 pendência" : pend.length + " pendências"}:*\n\n${pend.map(linP).join("\n\n")}\n\n${trava ? `Para emitir, preciso que você me envie: *${listaE(pedir)}*.` : `${pend.length === 1 ? "Essa nota já está em emissão e te envio assim que ficar pronta. 💜" : "Essas notas já estão em emissão e te envio assim que ficarem prontas. 💜"}${pedir.length ? `\nPara completar seu cadastro, me envie também: *${listaE(pedir)}*.` : ""}`}` : "";
    return `Olá${pn ? ", *" + pn + "*" : ""}! 😊${arr.length ? `\n${arr.length === 1 ? "Segue a *nota fiscal* emitida" : `Seguem as *${arr.length} notas fiscais* emitidas`}${pn ? " em seu nome" : ""}:\n\n${arr.map(lin).join("\n\n")}` : ""}${blocoP}\n\n_Qualquer dúvida, é só chamar!_`;
  }
  // emitidas: uma caixinha por pessoa, com todas as notas dela dentro
  function gruposEmit(arr) {
    const pidNome = {}; for (const n of arr) if (n.paciente_id) pidNome[norm(n.nome)] = n.paciente_id;
    const G = new Map(); for (const n of arr) { const key = n.paciente_id || pidNome[norm(n.nome)] || "n:" + norm(n.nome); if (!G.has(key)) G.set(key, []); G.get(key).push(n); }
    return [...G.values()].map(g => g.sort((a, b) => refNF(a).localeCompare(refNF(b)) || (parseInt(numNF(a.numero_nf)) || 0) - (parseInt(numNF(b.numero_nf)) || 0))); // pela data, da mais antiga para a mais nova
  }
  function caixaEmit(g, comPend) {
    // aba "Todas": g traz emitidas e pendentes da pessoa; as pendentes vão embaixo
    const pend0 = comPend ? g.filter(n => n.status === "pendente") : []; g = g.filter(n => n.status === "emitida");
    const n0 = [...g, ...pend0].find(n => n.paciente_id) || g[0] || pend0[0], nome = (n0.paciente_id && (pac(n0.paciente_id) || {}).nome) || n0.nome, cont = ehContador();
    const pend = cont ? [] : pend0, todos = [...g, ...pend], tel = todos.map(telNF).find(Boolean), h = !cont && tel ? waTexto(tel, msgNotasEmit(g, pend)) : "", ids = todos.map(n => n.id).join(",");
    return `<div class="nf-grp"><div class="nf-c-top">${av(nome)}<div class="nf-c-nm"><b>${esc(nome)}</b><small>${[g.length && (g.length === 1 ? "1 nota emitida" : `${g.length} notas emitidas`), pend0.length && (pend0.length === 1 ? "1 pendente" : pend0.length + " pendentes")].filter(Boolean).join(" · ")}</small></div><span class="nf-grp-q" title="${g.length + pend0.length} notas">${g.length + pend0.length}</span></div>
      <div class="nf-grp-l">${g.map(n => `<button class="nf-grp-i" data-action="verNota" data-id="${n.id}"><b>NF ${esc(numNF(n.numero_nf) || "—")}</b><span>${esc(rotuloNF(n.procedimento))}</span><small>${n.data_consulta ? dataBR(n.data_consulta) : "sem data"}</small><em>${totalNF(n) ? reaisNF(totalNF(n)) : ""}</em></button>`).join("")}</div>
      ${pend.length ? `<div class="nf-grp-pt">${ic("clock", "xs")}${pend.length === 1 ? "1 pendência" : pend.length + " pendências"}</div><div class="nf-grp-l">${pend.map(n => { const st = faltaNF(n).length ? "faltam dados da nota" : extrasNF(n).length ? "com o contador · cobrar cadastro" : "com o contador"; return `<button class="nf-grp-i nf-grp-pend" data-action="verNota" data-id="${n.id}"><b>Pendente</b><span>${esc(rotuloNF(n.procedimento))}</span><small>${n.data_consulta ? dataBR(n.data_consulta) : "sem data"}${" · " + st}</small><em>${totalNF(n) ? reaisNF(totalNF(n)) : ""}</em></button>`; }).join("")}</div>` : ""}
      ${cont ? "" : `<div class="nf-env-b nf-grp-b"><button class="btn sm" data-action="copiarIdsEmit" data-ids="${ids}">${ic("lista", "sm")}Copiar mensagem</button>${h ? `<a class="btn wa-ag sm" href="${esc(h)}" target="_blank" rel="noopener">${ic("wa", "sm")}Enviar no WhatsApp</a>` : ""}</div>`}</div>`;
  }
  // prévia do "Atualizar com a planilha": mostra o que vai mudar antes de gravar
  // abas da planilha: as puladas (sem o cabeçalho "Paciente", vazias…) aparecem como aviso; ocultas e "modelo" não
  const abasPuladas = r => (r.abas || []).filter(a => !a.lida && !/oculta|modelo/.test(a.motivo || "") && /\d|\b(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/.test(norm(a.aba))); // só abas de mês (não "Listas", "Parâmetros")
  const abasInfo = r => { if (!r.abas) return ""; const lidas = r.abas.filter(a => a.lida), pul = abasPuladas(r);
    return `${pul.map(a => `<div class="info warn">${ic("duv", "sm")}<span>Não li a aba <b>${esc(a.aba)}</b>: ${esc(a.motivo || "")}. Confira se ela tem a linha de títulos (Data, Paciente, Procedimento, Valor, Status, Nº NF).</span></div>`).join("")}
      <p class="dica-f">Abas lidas: ${lidas.map(a => `${esc(a.aba)} (${a.linhas || 0})`).join(" · ") || "nenhuma"}</p>`; };
  function modalPlanilha(r) {
    const tot = r.baixas.length + r.emitidas.length + r.pedidos.length;
    const lin = x => `<li><label class="pl-it"><input type="checkbox" class="pl-ck" value="${esc(x.k)}" ${x.marcado ? "checked" : ""}/><div><b>${esc(x.nome)}</b><span>${esc(rotuloNF(x.proc))} · ${x.valorTxt ? "R$ " + esc(x.valorTxt) + (x.valor != null ? "" : " · <u>valor a conferir</u>") : x.valor != null ? reaisNF(x.valor) : "<u>valor a conferir</u>"}${x.data ? " · " + dataBR(x.data) : ""}${x.nf ? ` · <i>NF ${esc(x.nf)}</i>` : ""}</span>${x.parecidas && x.parecidas.length ? `<small class="pl-par">⚠️ Pode ser repetida: no mesmo dia o app já tem ${x.parecidas.map(esc).join(" · ")}. Se for a mesma pessoa com o nome escrito diferente, deixe desmarcado. Só marque se for outro atendimento.</small>` : ""}<small class="pl-aba">${esc(x.aba || "")}${x.linha ? ", linha " + x.linha : ""}</small></div></label></li>`;
    const sec = (t, sub, a) => a.length ? `<div class="nf-sec">${t} <span class="q">${a.length}</span></div><p class="dica-f">${sub}</p><ul class="pl-lista">${a.map(lin).join("")}</ul>` : "";
    abrirModal(`<div class="sh-b">${tot ? `<p class="expl">Li ${r.lidas} linhas da planilha. Confira e <b>desmarque</b> o que não deve entrar no app:</p>
      ${sec("Dar baixa (já emitidas)", "Estavam pendentes no app e a planilha já tem o número da nota.", r.baixas)}
      ${sec("Notas emitidas novas", "Têm número na planilha e ainda não estavam no app.", r.emitidas)}
      ${sec("Pedidos novos", "Estão na planilha sem número e ainda não estão no app. Pode ter outras notas da mesma pessoa, sem problema. Só vêm desmarcados os que podem ser repetidos (mesma pessoa, mesmo dia).", r.pedidos)}`
      : `<div class="vazio-pl">✨ <b>Tudo em dia</b><p class="expl">Li ${r.lidas} linhas da planilha e o app já tem tudo.</p></div>`}${abasInfo(r)}</div>
      ${tot ? `<div class="sh-f"><button class="btn pri big" data-action="planilhaAplicar">${ic("check", "sm")}Atualizar os marcados</button></div>` : ""}`, "sheet", "Atualizar com a planilha");
  }
  function modalTelNF(n) {
    abrirModal(`<form class="sh-form" data-form="telNF"><input type="hidden" name="id" value="${n.id}"/><div class="sh-b"><div class="form">
      <p class="expl">${esc(primeiroNome(n.nome))} não tem celular cadastrado. Digite o WhatsApp dela para mandar a cobrança (fica salvo para as próximas).</p>
      <label>Celular / WhatsApp<input name="telefone" inputmode="tel" placeholder="(21) 99999-9999" autocomplete="off" required/></label>
      <div style="text-align:center"><button type="button" class="btn sm ghost" data-action="copiarMsgNF" data-id="${n.id}">${ic("lista", "sm")}Só copiar a mensagem</button></div>
    </div></div><div class="sh-f"><button class="btn wa-ag big" type="submit">${ic("wa", "sm")}Salvar e abrir o WhatsApp</button></div></form>`, "sheet", "Cobrar no WhatsApp");
  }
  const daPlanilhaNF = n => n.emitida_por === "planilha";
  const quandoEmit = n => n.emitida_em || n.data_consulta || n.pedida_em || "";
  const nfEmitidas = () => S.notas.filter(n => n.status === "emitida").sort((a, b) => quandoEmit(b).localeCompare(quandoEmit(a)) || (parseInt(b.numero_nf) || 0) - (parseInt(a.numero_nf) || 0));
  // prazo do contador: 48 horas úteis (2 dias úteis) a partir da data da consulta (na análise, do pagamento); sem data, a partir do pedido
  const prazoNF = n => { let d = n.data_consulta ? new Date(n.data_consulta + "T18:00") : new Date(n.pedida_em || Date.now()), k = 0; while (k < 2) { d = new Date(d.getTime() + D); if (util(d)) k++; } return d; };
  const tagPrazoNF = n => { const lim = prazoNF(n), r = lim - Date.now();
    return r < 0 ? `<span class="tag late"><span class="p"></span>atrasada · venceu ${quandoCurto(lim.toISOString())}</span>` : r < D ? `<span class="tag soon">vence ${quandoCurto(lim.toISOString())}</span>` : `<span class="tag">prazo ${dm(lim.toISOString())}</span>`; };
  function descricaoNF(n) {
    let t = `Serviços Médicos prestados pela Dra. Livia Bermanzon Horovitz (CRM 52.104301-3) Referente: ${n.procedimento}${n.data_consulta ? `, realizada na data ${dataBR(n.data_consulta)}` : ""}. Serviços Médicos prestados pelos próprios sócios no exercício da profissão regulamentada por legislação federal, isento da retenção de INSS.`;
    if (/kit/i.test(n.procedimento) && n.valor_kit) t += ` Material utilizado: Kit Coleta ${reaisNF(n.valor_kit)}.`;
    if (n.pagador_nome) t += ` Pagamento feito por ${n.pagador_nome}, inscrito(a) no CPF ${fmtCPF(n.pagador_cpf)}. Informação em conformidade com o art. 73 da IN RFB 1.500/2014.`;
    return t;
  }
  const enderecoNF = n => [n.rua && `${n.rua}${n.numero ? ", " + n.numero : ""}${n.complemento ? ", " + n.complemento : ""}`, n.bairro].filter(Boolean).join(", ");
  const ultimaNF = pid => S.notas.filter(n => n.paciente_id === pid && !daPlanilhaNF(n)).sort((a, b) => (b.pedida_em || "").localeCompare(a.pedida_em || ""))[0];

  // tabela de valores (toque para preencher). Kit: o valor do kit vai no campo próprio.
  const PRECOS_NF = [
    [/^an[áa]lise/i, [[250, "Pix"], [300, "cartão"], [660, "pacote com 3"]]],
    [/^consulta.*microsc/i, [[940, "consulta 690 + lâmina 250"], [740, "já pagou o sinal de R$ 200"]]],
    [/telemedicina/i, [[620, "à vista no Pix"], [690, "até 2x sem juros"]]],
    [/^consulta/i, [[690, "Pix ou dinheiro"], [740, "até 2x sem juros"], [850, "3x a 10x sem juros"]]]];
  function botoesValorNF(proc) {
    const t = (PRECOS_NF.find(([r]) => r.test(proc || "")) || [])[1]; if (!t) return "";
    return `<span class="nf-vals-t">${/telemedicina/i.test(proc) ? "On-line" : /^an[áa]lise/i.test(proc) ? "Análise da lâmina" : /microsc/i.test(proc) ? "Consulta + lâmina" : "Presencial"}:</span>` + t.map(([v, l]) => `<button type="button" class="nf-val" data-action="nfValor" data-v="${v}"><b>R$ ${v}</b><small>${l}</small></button>`).join("");
  }
  function modalPedirNota(pid, id) {
    const n0 = id ? S.notas.find(x => x.id === id) : null; pid = n0 ? n0.paciente_id : pid;
    const p = pid ? pac(pid) : null, ult = !n0 && pid ? ultimaNF(pid) : null, base = n0 || ult || (p ? { cpf: p.cpf, nascimento: p.nascimento, email: p.email, cep: p.cep, rua: p.rua, numero: p.numero, complemento: p.complemento, bairro: p.bairro, cidade: p.cidade, uf: p.uf } : {});
    const val = k => esc(base[k] == null ? "" : base[k]);
    const v = n0 || {};
    abrirModal(`<form class="sh-form" data-form="pedirNota">${n0 ? `<input type="hidden" name="id" value="${n0.id}"/>` : ""}<div class="sh-b"><div class="form">
      ${n0 ? `<input type="hidden" name="paciente_id" value="${pid || ""}"/><label>Nome da paciente (como sai na nota)<input name="nome_nota" required value="${esc(n0.nome || "")}" autocomplete="off" data-nf-nome/></label><div class="nf-sug" id="nfSug">${pid ? (() => { const atual = String(n0.nome || "").trim().replace(/\s+/g, " "), cad = (pac(pid) || {}).nome || "", nc = cad ? nomeBonito(atual, cad) : ""; return `<span class="nf-lig">${ic("check", "xs")}Ligada ao cadastro de ${esc(cad)}</span>${nc && nc !== atual ? ` <button type="button" class="nf-cp" data-action="nfNomeCompleto" data-v="${esc(nc)}">${norm(nc) === norm(atual) ? "arrumar maiúsculas e acentos" : "usar nome completo"}</button>` : ""}`; })() : ""}</div>` : picker(pid)}
      <div id="nfHist">${pid && !n0 ? histNF(pid) : ""}</div>
      <div class="campo"><span class="rot">Procedimento (nome oficial da NF)</span><div class="nf-proc">${NF_PROC.map((x, i) => `<label class="ma-ch"><input type="radio" name="procedimento" value="${esc(x)}" ${(v.procedimento || (n0 ? "" : base.procedimento) || NF_PROC[0]) === x ? "checked" : ""}/><span><b>${esc(x)}</b></span></label>`).join("")}</div></div>
      <div class="two"><label>Valor (R$)<input name="valor" inputmode="decimal" value="${v.valor != null ? String(v.valor).replace(".", ",") : ""}" placeholder="0,00" required/></label><label>Data da consulta <small style="font-weight:600;color:var(--muted)">(análise: do pagamento)</small><input type="date" name="data_consulta" value="${v.data_consulta || toDateInput(new Date())}"/></label></div>
      <div class="nf-vals" id="nfVals">${botoesValorNF(v.procedimento || (n0 ? "" : base.procedimento) || NF_PROC[0])}</div>
      <label class="nf-kit" ${/kit/i.test(v.procedimento || "") ? "" : "hidden"}>Valor do kit coleta (R$)<input name="valor_kit" inputmode="decimal" value="${v.valor_kit != null ? String(v.valor_kit).replace(".", ",") : ""}" placeholder="250,00"/></label>
      <div class="nf-sec">Dados para a nota ${ult && !n0 ? `<small>vieram do pedido de ${dm(ult.pedida_em)} · confira</small>` : ""}</div>
      <div class="two"><label>CPF<input name="cpf" inputmode="numeric" value="${esc(fmtCPF(base.cpf || ""))}" placeholder="000.000.000-00" autocomplete="off"/></label><label>Nascimento<input type="date" name="nascimento" value="${esc(base.nascimento || (p && p.nascimento) || "")}"/></label></div>
      <div class="two"><label>Telefone<input name="telefone" inputmode="tel" value="${esc(fmtTelNF(base.telefone || (p && p.telefone) || ""))}"/></label><label>E-mail<input name="email" type="email" value="${val("email") || esc((p && p.email) || "")}"/></label></div>
      <label>CEP<input name="cep" inputmode="numeric" value="${esc(fmtCep(base.cep || ""))}" placeholder="00000-000" maxlength="9" data-cep data-cep-nf/></label><p class="cep-onde" id="cepNF"></p>
      <label>Rua<input name="rua" value="${val("rua")}"/></label>
      <div class="two"><label>Número<input name="numero" value="${val("numero")}"/></label><label>Complemento<input name="complemento" value="${val("complemento")}" placeholder="ap, bloco…"/></label></div>
      <label>Bairro<input name="bairro" value="${val("bairro")}"/></label>
      <div class="two"><label>Cidade<input name="cidade" value="${val("cidade")}"/></label><label style="max-width:90px">UF<input name="uf" maxlength="2" value="${val("uf")}"/></label></div>
      <label class="check nf-sw"><input type="checkbox" name="outro" ${v.pagador_nome ? "checked" : ""}/>Outra pessoa pagou</label>
      <div class="nf-pag" ${v.pagador_nome ? "" : "hidden"}><label>Nome de quem pagou<input name="pagador_nome" value="${esc(v.pagador_nome || "")}"/></label><label>CPF de quem pagou<input name="pagador_cpf" inputmode="numeric" value="${esc(fmtCPF(v.pagador_cpf || ""))}"/></label></div>
      <label>Observação (opcional)<input name="obs" value="${esc(v.obs || "")}" placeholder="Ex.: nota no nome da mãe"/></label>
      ${n0 ? `<div style="text-align:center"><button type="button" class="btn sm ghost danger" data-action="excluirNota" data-id="${n0.id}">${ic("trash", "sm")}Excluir pedido</button></div>` : ""}
    </div></div><div class="sh-f"><button class="btn pri big" type="submit">${ic("check", "sm")}${n0 ? "Salvar" : "Enviar para o contador"}</button></div></form>`, "sheet", n0 ? "Editar pedido de nota" : "Pedir nota fiscal");
  }
  // último pedido e aviso de repetição
  // notas da mesma pessoa: pela ficha, pelo CPF ou pelo nome (quando a nota não está ligada a uma ficha)
  const notasDaPessoa = pid => { const p = pac(pid) || {}, c = so(p.cpf), k = norm(p.nome || "");
    return S.notas.filter(n => n.paciente_id === pid || (c.length === 11 && so(n.cpf) === c) || (!n.paciente_id && k && norm(n.nome) === k)); };
  const ehSinalNF = n => /^sinal/i.test(n.procedimento || "");
  // ao pedir uma nota nova: mostra o que a pessoa teve recentemente (ex.: pagou o sinal de R$ 200)
  function histNF(pid) {
    const arr = notasDaPessoa(pid).sort((a, b) => refNF(b).localeCompare(refNF(a)));
    if (!arr.length) return "";
    const diasDe = n => Math.floor((Date.now() - new Date(refNF(n) + "T12:00")) / D);
    const rec = arr.filter(n => diasDe(n) <= 120);
    const sinal = rec.find(n => ehSinalNF(n) && !rec.some(x => !ehSinalNF(x) && !/^an[áa]lise/i.test(x.procedimento || "") && x.data_consulta && x.data_consulta >= refNF(n)));
    const lin = n => `<li><b>${dataBR(refNF(n))}</b> · ${esc(n.procedimento)} · ${reaisNF(totalNF(n))} · ${n.status === "emitida" ? `<span class="ok-t">NF ${esc(numNF(n.numero_nf) || "")}</span>` : "pendente"}</li>`;
    return (sinal ? `<div class="warn-nf"><b>💡 Pagou o sinal de ${reaisNF(sinal.valor)} em ${dataBR(refNF(sinal))}</b><br>Na nota da consulta, desconte o sinal: consulta + lâmina 940 → <b>740</b>; só consulta 690 → <b>490</b>.</div>` : "") +
      (rec.length ? `<div class="${rec.some(n => diasDe(n) <= 30) ? "warn-nf" : "info"}"><b>⚠️ ${rec.length === 1 ? "Já tem 1 nota recente" : `Já tem ${rec.length} notas recentes`} desta pessoa</b><ul class="nf-rec">${rec.slice(0, 5).map(lin).join("")}</ul>Confira antes de pedir de novo.</div>`
        : `<div class="info">📋 Última nota: ${dataBR(refNF(arr[0]))} · ${esc(arr[0].procedimento)} · ${reaisNF(totalNF(arr[0]))}</div>`);
  }
  // lista de notas na ficha da paciente
  function notasDaPaciente(pid) {
    const arr = S.notas.filter(n => n.paciente_id === pid).sort((a, b) => refNF(b).localeCompare(refNF(a)));
    if (!arr.length) return "";
    return secT("Notas fiscais", arr.length) + `<div class="nf-hist">${arr.map(n => `<button class="nf-h" data-action="verNota" data-id="${n.id}"><b>${n.status === "emitida" ? "NF " + esc(numNF(n.numero_nf)) : faltaNF(n).length ? "Falta dados" : "Para emitir"}</b><span>${dataBR(n.data_consulta)}</span><span>${esc(n.procedimento)}</span><span>${reaisNF(totalNF(n))}</span></button>`).join("")}</div>`;
  }
  // mesma pessoa: pelo CPF; sem CPF, pela ficha ou pelo nome
  const mesmasNF = n => { const c = so(n.cpf).length === 11 ? so(n.cpf) : "", k = norm(n.nome);
    return S.notas.filter(x => x.status === "pendente" && (x.id === n.id || (n.paciente_id && x.paciente_id === n.paciente_id) || (c && so(x.cpf) === c) || (!n.paciente_id && !c && norm(x.nome) === k))); };
  // confere o valor com a tabela (de outubro em diante). Também valem:
  // · consulta menos o sinal de R$ 200; · complemento: consulta menos a lâmina já paga (250, ou 220 quando veio do pacote de 3);
  // · on-line antiga R$ 600; · valor conferido à mão (ex.: desconto da Dra.)
  function valorForaNF(n) {
    if (n.status !== "pendente" || antigaNF(n) || n.valor == null || n.valor === "" || ehSinalNF(n) || n.valor_conferido) return false;
    const t = (PRECOS_NF.find(([r]) => r.test(n.procedimento || "")) || [])[1]; if (!t) return false;
    const v = Number(n.valor), ok = t.map(x => x[0]);
    if (/^consulta.*microsc/i.test(n.procedimento)) ok.push(990, 1100, 490, 540, 650);
    if (/telemedicina/i.test(n.procedimento)) ok.push(600);
    if (!/^an[áa]lise/i.test(n.procedimento)) ok.push(...ok.flatMap(x => [x - 200, x - 250, x - 220]));
    return !ok.includes(v);
  }
  // na lista de cobrança: um cartão só por pessoa (as outras notas dela ficam no "ver todas")
  const cobradoPessoaNF = n => mesmasNF(n).map(x => x.cobrado_em).filter(Boolean).sort().pop() || null;
  function umaPorPessoaNF(arr) {
    const vistas = new Set();
    return arr.filter(n => { if (vistas.has(n.id)) return false; mesmasNF(n).forEach(x => vistas.add(x.id)); return true; });
  }
  function linhaNF(n, agrupa) {
    const grp = n.status === "pendente" ? mesmasNF(n) : [n], qtd = n.status === "pendente" ? grp.length : 0;
    const cob = n.status === "pendente" ? cobradoPessoaNF(n) : null; // cobrança vale para a pessoa (a mensagem leva todas)
    const junto = agrupa && qtd > 1, ord = junto ? [...grp].sort((a, b) => refNF(a).localeCompare(refNF(b))) : null;
    const emit = n.status === "emitida", falta = emit ? [] : faltaNF(n), extra = emit || ehContador() ? [] : extrasNF(n), tom = emit ? "ok" : falta.length ? "late" : "soon";
    const status = emit ? `<span class="tag ok">${ic("check", "xs")}NF ${esc(numNF(n.numero_nf) || "")}${daPlanilhaNF(n) ? "" : " · " + dm(n.emitida_em)}</span>` : falta.length ? "" : tagPrazoNF(n);
    const semFicha = !n.paciente_id && !emit && !ehContador();
    return `<button class="nf-card t-${tom} ${semFicha ? "sem-ficha" : ""}" data-action="verNota" data-id="${n.id}">
      ${semFicha ? `<span class="nf-semficha">${ic("user", "xs")}Sem cadastro de paciente</span>` : ""}
      <div class="nf-c-top">${av(n.nome)}<div class="nf-c-nm"><b>${esc(n.nome)}</b><small>${junto ? `${qtd} notas · ${[dm(refNF(ord[0])), dm(refNF(ord[ord.length - 1]))].filter((v, i, a) => v && a.indexOf(v) === i).join(" a ")}` : n.data_consulta ? (/an[áa]lise|sinal/i.test(n.procedimento || "") ? "pago em " : "consulta ") + dataBR(n.data_consulta) : ehAnaliseNF(n) ? "sem data do pagamento" : "sem data da consulta"}</small></div><span class="nf-c-v">${junto ? `${reaisNF(grp.reduce((s, x) => s + (Number(totalNF(x)) || 0), 0))}<small>no total</small>` : reaisNF(totalNF(n))}${!junto && kitNF(n) ? `<small>inclui kit ${reaisNF(n.valor_kit)}</small>` : ""}</span></div>
      ${qtd > 1 ? `<span class="nf-c-mais" data-action="nfMesma" data-id="${n.id}" role="button">${ic("nf", "xs")}${junto ? "ver as " + qtd + " notas uma a uma" : `${qtd} notas pendentes ${so(n.cpf).length === 11 ? "deste CPF" : "desta paciente"} · ver todas`}</span>` : ""}
      <div class="nf-c-proc">${junto ? [...new Set(ord.map(x => rotuloNF(x.procedimento || "")))].map(esc).join(" · ") : esc(n.procedimento || "")}</div>
      ${falta.length ? `<div class="nf-c-falta"><span>Falta</span>${falta.map(f => `<i>${esc(f)}</i>`).join("")}</div>` : ""}
      ${extra.length ? `<div class="nf-c-falta nf-c-extra"><span>Cobrar também</span>${extra.map(f => `<i>${esc(f)}</i>`).join("")}</div>` : ""}
      ${!emit && (falta.length || extra.length) && !ehContador() && !S.espiar ? `<div class="nf-c-acts">${pedidoPaciente(n).length ? `<span class="btn wa-ag sm nf-cobrar" data-action="cobrarNF" data-id="${n.id}" role="button">${ic("wa", "sm")}${cob ? "Cobrar de novo" : "Cobrar no WhatsApp"}</span>` : ""}
        <span class="msg-tog ${cob ? "on" : ""}" data-action="cobradoNF" data-id="${n.id}" role="button" aria-pressed="${!!cob}" title="${cob ? "toque para desmarcar" : "toque quando cobrar"}">${ic(cob ? "check" : "wa", "xs")}${cob ? "Cobrado " + quandoCurto(cob) : "Já cobrei?"}</span>
        ${waLink(telNF(n)) ? `<span class="btn sm wa-preto" data-action="waSoltoNF" data-id="${n.id}" role="button" title="Só abrir a conversa, sem mensagem">${ic("wa", "sm")}Abrir conversa</span>` : ""}
        <span class="btn sm nf-atual" data-action="editarNota" data-id="${n.id}" role="button">${ic("edit", "sm")}Atualizar dados</span></div>` : ""}
      ${valorForaNF(n) && !ehContador() ? `<div class="nf-c-tags"><span class="tag soon nf-conf" data-action="valorConferidoNF" data-id="${n.id}" role="button" title="Tabela: análise 250/300/660 · on-line 620/690 · presencial 690/740/850 · consulta + lâmina 940 (740 com sinal) · complemento: consulta − 250 ou − 220. Toque se o valor estiver certo (ex.: desconto da Dra.)">confira o valor · toque se estiver certo</span></div>` : ""}
      ${status || n.pagador_nome ? `<div class="nf-c-tags">${status}${n.pagador_nome ? `<span class="tag">pago por ${esc(primeiroNome(n.pagador_nome))}</span>` : ""}</div>` : ""}
    </button>`;
  }
  // painel no início da tela do contador
  function painelContador() {
    const P = nfPendRec(), F = nfFaltam().filter(n => !antigaNF(n)), atr = P.filter(atrasadaNF).length, mes = new Date().toISOString().slice(0, 7);
    const semData = F.filter(n => faltaNF(n).includes("data da consulta")).length, dados = F.length - semData;
    const em = S.notas.filter(n => n.status === "emitida" && !daPlanilhaNF(n) && (n.emitida_em || "").slice(0, 7) === mes).length;
    const q = (n, l, sub, cls = "", v = "") => `<${v ? `button data-action="tile" data-tab="notas" data-k="nf" data-v="${v}"` : "div"} class="pc-q ${cls}"><b>${n}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ""}</${v ? "button" : "div"}>`;
    const tod = [...nfPendentes(), ...nfFaltam()], antAgo = tod.filter(n => refNF(n) < "2026-08-01").length, agoSet = tod.filter(n => refNF(n) >= "2026-08-01" && refNF(n) < NF_CORTE).length;
    return `<div class="pc">${q(P.length + F.length, "notas pendentes no total", "de outubro em diante · com o contador + aguardando equipe", "tot")}${q(P.length, "para emitir", atr ? `${atr} ${plural(atr, "atrasada", "atrasadas")} · ${P.length - atr} em dia` : P.length ? "todas em dia" : "nada agora ✨", atr ? "late" : "pri", "emitir")}
      ${q(dados, "aguardando dados", "a equipe está completando (CPF, endereço…)")}${q(semData, "aguardando data da consulta", "pagaram e ainda vão consultar")}${q(em, "emitidas este mês", "", "ok", "emitidas")}</div>
      ${antAgo || agoSet ? `<div class="pc-ant">${ic("hour", "sm")}<span><b>Notas antigas ainda pendentes</b> · para não esquecer e decidir o que fazer: ${[antAgo && `<b>${antAgo}</b> ${plural(antAgo, "anterior", "anteriores")} a agosto`, agoSet && `<b>${agoSet}</b> de agosto e setembro`].filter(Boolean).join(" · ")}. ${nfPendAnt().length ? (nfPendAnt().length === 1 ? "A <b>1</b> que já tem todos os dados está na aba <b>Anteriores a outubro</b>." : `As <b>${nfPendAnt().length}</b> que já têm todos os dados estão na aba <b>Anteriores a outubro</b>.`) : ""}</span></div>` : ""}`;
  }
  // busca das notas: escolhe antes por onde procurar (nome, nº da nota ou CPF)
  const BUSCA_NF = { nome: ["Nome", "Digite o nome da paciente"], nf: ["Nº da nota", "Digite o número da nota"], cpf: ["CPF", "Digite o CPF"] };
  function filtraBuscaNF(arr) {
    const q = norm(S.f.nfBusca || ""), qd = so(q), por = BUSCA_NF[S.f.nfPor] ? S.f.nfPor : "nome"; if (!q) return arr;
    if (por === "nf") return qd ? arr.filter(n => so(n.numero_nf).includes(qd)) : [];
    if (por === "cpf") return qd.length >= 3 ? arr.filter(n => [n.cpf, n.pagador_cpf, n.nome].some(v => so(v).includes(qd))) : [];
    return arr.filter(n => norm(n.nome).includes(q));
  }
  function vNotas() {
    const cont = ehContador(), nova = n => !antigaNF(n), E = nfEmitidas();
    // as anteriores a outubro ficam numa aba só delas (para todos; o contador vê só as que já têm todos os dados)
    const F = nfFaltam().filter(nova), P = nfPendentes().filter(nova), X = cont ? [] : nfSoCobrar().filter(nova), SD = cont ? [] : nfSemData().filter(nova), Fc = F.filter(n => !soFaltaData(n));
    const ANT = cont ? nfPendAnt() : S.notas.filter(n => n.status === "pendente" && antigaNF(n)).sort((a, b) => refNF(a).localeCompare(refNF(b)));
    const abas = cont ? [["emitir", "Para emitir", P.length], ["antigas", "Anteriores a outubro", ANT.length], ["emitidas", "Emitidas", null]] : [["emitir", "Com o contador", P.length], ["faltam", "A cobrar", Fc.length + X.length], ["semdata", "Aguardando consulta", SD.length], ["emitidas", "Emitidas", null], ["todas", "Todas", null], ["antigas", "Anteriores a outubro", ANT.length]];
    if (!abas.some(a => a[0] === S.f.nf)) S.f.nf = !cont && F.length && !P.length ? "faltam" : "emitir";
    const k = S.f.nf, q = norm(S.f.nfBusca || "");
    let arr = k === "emitir" ? P : k === "faltam" ? [...Fc, ...X] : k === "semdata" ? SD : k === "antigas" ? ANT : k === "todas" ? S.notas.filter(n => n.status === "emitida" || n.status === "pendente").sort((a, b) => refNF(b).localeCompare(refNF(a))) : E;
    if (q) arr = filtraBuscaNF(arr);
    const TXT = { emitir: cont ? "Toque na paciente para ver os dados, copiar a descrição e informar o número da nota. Prazo: 48 horas úteis a partir da data da consulta (na análise, do pagamento)." : "Pedidos completos, esperando o contador emitir (prazo de 48 horas úteis a partir da data da consulta).",
      faltam: "Tudo o que precisa cobrar da paciente. As de cima ainda não foram para o contador (faltam dados da nota); as do fim já estão com o contador e só falta e-mail, nascimento ou endereço (CEP, rua, número, bairro, estado). As anteriores a outubro ficam na última aba.", emitidas: "Notas já emitidas, com o número (inclui as da planilha). Busque pelo nome da paciente ou pelo nº da nota.", todas: "Tudo de cada paciente: as notas emitidas e, embaixo, as pendentes. A mensagem leva as duas partes.",
      antigas: cont ? "Notas de antes de outubro/2026, separadas do dia a dia. Já têm todos os dados e também precisam ser emitidas." : "Notas pendentes de antes de outubro/2026, separadas do dia a dia. As que já têm todos os dados estão com o contador; as outras ainda precisam de dados.",
      semdata: "Pagaram (sinal ou consulta) e estão esperando a lâmina chegar para agendar. Quando marcar a consulta, toque em Atualizar dados e coloque a data: aí a nota segue para o contador." };
    return `<div class="narrow">${cont ? painelContador() : `<div class="page-acts"><button class="btn pri" data-action="pedirNota">${ic("nf", "sm")}Pedir nota fiscal</button>${S.espiar ? "" : `<button class="btn" data-action="planilhaNF" title="Traz para o app as notas e pedidos lançados na planilha do Google">${ic("reabrir", "sm")}Atualizar com a planilha</button>`}</div>`}
      ${chips("nf", abas)}
      <div class="nf-top"><div class="nf-busca"><select id="nfPor" aria-label="Pesquisar por">${Object.entries(BUSCA_NF).map(([v, [t]]) => `<option value="${v}" ${(S.f.nfPor || "nome") === v ? "selected" : ""}>${t}</option>`).join("")}</select><div class="busca">${ic("search")}<input type="search" id="nfBusca" placeholder="${(BUSCA_NF[S.f.nfPor] || BUSCA_NF.nome)[1]}" value="${esc(S.f.nfBusca || "")}" ${S.f.nfPor === "nome" || !S.f.nfPor ? "" : 'inputmode="numeric"'} autocomplete="off"/></div></div>
      <button class="btn" data-action="baixarNFmenu">${ic("baixar", "sm")}Baixar</button></div>
      <p class="expl">${TXT[k]}</p>
      ${arr.length && k === "antigas" ? [["Faltam dados", arr.filter(n => faltaNF(n).length), !cont], ["Com o contador", arr.filter(n => !faltaNF(n).length), false]].filter(g => g[1].length).map(([t, g, ag]) => [t, ag ? umaPorPessoaNF(g) : g, ag]).map(([t, g, ag]) => `<div class="sec-t">${t}<span class="q">${g.length}</span></div><div class="nf-lista">${g.map(n => linhaNF(n, ag)).join("")}</div>`).join("")
        : arr.length && k === "faltam" ? [["Faltam dados da nota", arr.filter(n => faltaNF(n).length)], ["Já com o contador · cobrar e-mail, nascimento ou endereço", arr.filter(n => !faltaNF(n).length)]].filter(g => g[1].length).map(([t, g]) => [t, umaPorPessoaNF(g).sort((a, b) => !!cobradoPessoaNF(a) - !!cobradoPessoaNF(b))]).map(([t, g]) => `<div class="sec-t">${t}<span class="q">${g.length}</span></div><div class="nf-lista">${g.map(n => linhaNF(n, true)).join("")}</div>`).join("")
        : arr.length && (k === "emitidas" || k === "todas") ? (() => { const G = gruposEmit(arr), mx = q ? G.length : 40; return `<div class="nf-lista">${G.slice(0, mx).map(g => caixaEmit(g, k === "todas")).join("")}</div>${G.length > mx ? `<p class="expl nf-mais">Mostrando as ${mx} pacientes com notas mais recentes (de ${G.length}). Para achar uma mais antiga, busque pelo nome, nº da nota ou CPF.</p>` : ""}`; })()
        : arr.length ? `<div class="nf-lista">${arr.map(n => linhaNF(n)).join("")}</div>` : `<div class="group">${vazio(k === "emitidas" ? "Nenhuma nota emitida ainda" : k === "faltam" ? "Nada para cobrar ✨" : k === "semdata" ? "Nenhuma paciente esperando data de consulta ✨" : k === "antigas" ? "Nenhuma nota pendente de antes de outubro ✨" : "Nada para emitir agora ✨", "", "nf", k !== "emitidas")}</div>`}</div>`;
  }
  const campoNF = (rot, v, copia = true) => v ? `<div class="nf-f"><span>${rot}</span><b>${esc(v)}</b>${copia ? `<button type="button" class="nf-cp" data-action="copiarNF" data-v="${esc(v)}">copiar</button>` : ""}</div>` : "";
  let voltarListaNF = null; // nota aberta pela lista "ver todas": mostra o botão de voltar para a lista
  function modalNota(id, deLista) {
    voltarListaNF = deLista || null;
    const n = S.notas.find(x => x.id === id); if (!n) return;
    const falta = faltaNF(n), desc = descricaoNF(n), cont = ehContador();
    const tW = !cont && waLink(telNF(n));
    abrirModal(`<div class="sh-b">${voltarListaNF ? `<button type="button" class="btn sm nf-voltar" data-action="nfMesma" data-id="${esc(voltarListaNF)}">${ic("voltar", "sm")}Voltar para a lista</button>` : ""}<div class="nf-cab"><div class="nf-cab-n"><b>${esc(n.nome)}</b><div class="nf-cab-b"><button type="button" class="nf-cp" data-action="copiarNF" data-v="${esc(n.nome)}">copiar nome</button>${tW ? `<a class="btn sm wa-preto" href="${esc(tW)}" target="_blank" rel="noopener" title="Abrir o WhatsApp da paciente, sem mensagem">${ic("wa", "sm")}WhatsApp</a>` : ""}</div></div><span>pedida ${quandoCurto(n.pedida_em)}${n.pedida_por ? " · por " + esc(primeiroNome(n.pedida_por)) : ""}</span>
        ${n.status === "emitida" ? `<span class="tag ok">NF ${esc(numNF(n.numero_nf) || "")} ${daPlanilhaNF(n) ? "· registrada na planilha" : "emitida " + quandoCurto(n.emitida_em)}</span>` : falta.length ? `<span class="tag late">falta: ${falta.join(", ")}</span>` : tagPrazoNF(n)}</div>
      <div class="nf-sec">Tomador</div><div class="nf-box">${campoNF("Nome", n.nome)}${campoNF("CPF", fmtCPF(n.cpf))}${campoNF("Telefone", fmtTelNF(n.telefone))}${campoNF("E-mail", n.email)}${campoNF("CEP", fmtCep(n.cep || ""))}${campoNF("Endereço", enderecoNF(n))}${campoNF("Município / UF", [n.cidade, n.uf].filter(Boolean).join(" / "), false)}</div>
      <div class="nf-sec">Serviço</div><div class="nf-box">${campoNF("Cód. tributação", NF_FIXO.codigo)}${campoNF("Código NBS", NF_FIXO.nbs)}${campoNF("Local", NF_FIXO.local, false)}${campoNF("Valor", reaisNF(totalNF(n)))}${kitNF(n) ? campoNF("Consulta + kit", `${reaisNF(n.valor)} + kit ${reaisNF(n.valor_kit)}`, false) : ""}${campoNF("Data consulta", dataBR(n.data_consulta), false)}</div>
      <div class="nf-sec">Descrição do serviço</div><div class="nf-desc">${esc(desc)}<div><button type="button" class="nf-cp" data-action="copiarNF" data-v="${esc(desc)}">copiar descrição</button></div></div>
      ${n.obs ? `<div class="info">${ic("duv", "sm")}<span>${esc(n.obs)}</span></div>` : ""}
      ${n.origem_planilha && !ehContador() ? `<p class="expl">Veio da planilha · aba <b>${esc(n.origem_planilha)}</b>${n.nome_planilha && norm(n.nome_planilha) !== norm(n.nome) ? ` · lá está como “${esc(n.nome_planilha)}”` : ""}</p>` : ""}
      ${n.status === "pendente" && !falta.length ? `<form class="nf-emit" data-form="emitirNF"><input type="hidden" name="id" value="${n.id}"/><input name="numero_nf" inputmode="numeric" placeholder="Nº da NF" required autocomplete="off"/><button class="btn pri" type="submit">${ic("check", "sm")}Emitida</button></form>` : ""}
      ${n.status === "emitida" && !cont ? (() => { const E = emitidasDaPessoa(n), h = waTexto(telNF(n), msgNotasEmit(E)); return `<div class="nf-sec">Mandar para a paciente</div><div class="nf-box nf-env"><p class="expl">${E.length === 1 ? "1 nota emitida" : `${E.length} notas emitidas`} desta paciente: ${E.map(x => "NF " + esc(x.numero_nf || "")).join(", ")}</p><div class="nf-env-b"><button type="button" class="btn sm" data-action="copiarNotasEmit" data-id="${n.id}">${ic("lista", "sm")}Copiar mensagem</button>${h ? `<a class="btn wa-ag sm" href="${esc(h)}" target="_blank" rel="noopener">${ic("wa", "sm")}Enviar no WhatsApp</a>` : ""}</div></div>`; })() : ""}
      ${n.status === "emitida" ? `<button class="lnk" data-action="desfazerNF" data-id="${n.id}">${ic("reabrir", "xs")}voltar para "para emitir"</button>` : ""}
      ${!cont ? `<div style="text-align:center;margin-top:10px"><button class="btn sm" data-action="editarNota" data-id="${n.id}">${ic("edit", "sm")}Editar pedido</button></div>` : ""}
      <p class="dica-f" style="margin-top:12px">Prestador: ${NF_FIXO.prestador}</p></div>`, "sheet", "Nota fiscal");
  }
  // PDF e Excel do contador: só as notas pendentes, prontas para emitir (letra maior; nome e data em negrito)
  async function baixarNFpdf() {
    try {
      if (!window.jspdf) await carregarScript("vendor/jspdf-2.5.1.umd.min.js");
      if (!window.jspdf.jsPDF.API.autoTable) await carregarScript("vendor/jspdf.plugin.autotable-3.8.2.min.js");
      const doc = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" }), W = doc.internal.pageSize.getWidth();
      const cor = [94, 47, 90], agora = new Date(), arr = nfPendRec(), ant = nfPendAnt();
      doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(...cor); doc.text(`Notas fiscais para emitir (${arr.length + ant.length})`, 14, 17);
      doc.setFont("helvetica", "normal"); doc.setFontSize(10.5); doc.setTextColor(110);
      doc.text(`Dra. Lívia Horovitz · gerado em ${agora.toLocaleDateString("pt-BR")} às ${agora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`, 14, 24);
      const C = [["Data", n => dataBR(n.data_consulta)], ["Paciente", n => n.nome], ["CPF", n => fmtCPF(n.cpf)], ["Procedimento", n => n.procedimento || ""],
        ["Valor", n => reaisNF(totalNF(n)) + (kitNF(n) ? `\n(${reaisNF(n.valor)} + kit ${reaisNF(n.valor_kit)})` : "")],
        ["Endereço", n => [enderecoNF(n), [n.cidade, n.uf].filter(Boolean).join("/"), n.cep ? "CEP " + fmtCep(n.cep) : ""].filter(Boolean).join(" · ")],
        ["NF em nome de", n => n.pagador_nome ? `${n.pagador_nome}\nCPF ${fmtCPF(n.pagador_cpf)}` : ""]];
      let y = 30;
      const tabela = (lista, titulo) => {
        if (titulo) { if (y > doc.internal.pageSize.getHeight() - 40) { doc.addPage(); y = 16; } doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(...cor); doc.text(titulo, 14, y + 4); y += 8; }
        doc.autoTable({ startY: y, head: [C.map(c => c[0])], body: lista.length ? lista.map(n => C.map(c => c[1](n))) : [[{ content: "Nenhuma nota pendente", colSpan: C.length }]],
          theme: "grid", styles: { font: "helvetica", fontSize: 11, cellPadding: 3, lineColor: [225, 218, 228], lineWidth: .25, textColor: 30, valign: "middle", overflow: "linebreak" },
          headStyles: { fillColor: cor, textColor: 255, fontStyle: "bold", fontSize: 11 }, alternateRowStyles: { fillColor: [248, 245, 249] }, margin: { left: 12, right: 12 },
          columnStyles: { 0: { fontStyle: "bold", cellWidth: 25 }, 1: { fontStyle: "bold", cellWidth: 52 }, 2: { cellWidth: 36 }, 3: { cellWidth: 40 }, 4: { cellWidth: 27 }, 6: { cellWidth: 40 } },
          didDrawPage: () => { doc.setFontSize(8); doc.setTextColor(150); doc.text(`página ${doc.internal.getNumberOfPages()}`, W - 12, doc.internal.pageSize.getHeight() - 6, { align: "right" }); } });
        y = doc.lastAutoTable.finalY + 10;
      };
      tabela(arr, ant.length ? `De outubro em diante (${arr.length})` : "");
      if (ant.length) tabela(ant, `Anteriores a outubro (${ant.length})`);
      doc.save(`notas-para-emitir-${ymd(agora)}.pdf`); toast("PDF baixado ✓");
    } catch (e) { toast("⚠️ " + (e.message || "Não deu para gerar o PDF")); }
  }
  async function baixarNF() {
    try {
      if (!window.__xlsxEstilo) { await carregarScript("vendor/xlsx-js-style-1.2.0.min.js").catch(() => carregarScript("https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js")); window.__xlsxEstilo = true; } // versão que grava negrito e tamanho de letra
      const cols = [["Data da consulta", n => dataBR(n.data_consulta), 16, true], ["Paciente", n => n.nome, 36, true], ["CPF", n => fmtCPF(n.cpf), 17],
        ["Procedimento", n => n.procedimento || "", 40], ["Valor", n => n.valor != null && n.valor !== "" ? Number(totalNF(n)) : "", 12], ["Kit coleta", n => kitNF(n) ? Number(n.valor_kit) : "", 11],
        ["NF em nome de / Pagador", n => n.pagador_nome ? `${n.pagador_nome} (CPF ${fmtCPF(n.pagador_cpf)})` : "", 32], ["Telefone", n => fmtTelNF(n.telefone), 17], ["E-mail", n => n.email || "", 30],
        ["CEP", n => fmtCep(n.cep || ""), 11], ["Endereço", n => enderecoNF(n), 44], ["Cidade", n => n.cidade || "", 18], ["UF", n => n.uf || "", 6],
        ["Descrição do serviço", n => descricaoNF(n), 60], ["Observações", n => n.obs || "", 30]];
      const folha = arr => {
        const aoa = [cols.map(c => c[0]), ...(arr.length ? arr.map(n => cols.map(c => c[1](n))) : [["Nenhuma nota pendente"]])];
        const ws = XLSX.utils.aoa_to_sheet(aoa), borda = { style: "thin", color: { rgb: "E1DAE4" } };
        for (let r = 0; r < aoa.length; r++) for (let c = 0; c < cols.length; c++) {
          const ref = XLSX.utils.encode_cell({ r, c }); if (!ws[ref]) continue;
          ws[ref].s = r === 0 ? { font: { bold: true, sz: 13, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "5E2F5A" } }, alignment: { vertical: "center", wrapText: true }, border: { bottom: borda } }
            : { font: { sz: 13, bold: !!cols[c][3] }, alignment: { vertical: "center", wrapText: c === 13 }, border: { top: borda, bottom: borda, left: borda, right: borda }, ...(c === 4 || c === 5 ? { numFmt: '"R$" #,##0.00' } : {}) };
        }
        ws["!cols"] = cols.map(c => ({ wch: c[2] })); ws["!rows"] = aoa.map((_, i) => ({ hpt: i ? 30 : 26 })); ws["!freeze"] = { xSplit: 2, ySplit: 1 };
        return ws;
      };
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, folha(nfPendRec()), "Para emitir");
      if (nfPendAnt().length) XLSX.utils.book_append_sheet(wb, folha(nfPendAnt()), "Anteriores a outubro");
      XLSX.writeFile(wb, `notas-para-emitir-${ymd(new Date())}.xlsx`); toast("Planilha baixada ✓");
    } catch (e) { toast("⚠️ " + e.message); }
  }
  // casca do contador: só Notas fiscais
  function cascaContador() {
    S.tab = "notas";
    $("#sidenav").innerHTML = `<button class="nav-i on" data-action="nav" data-tab="notas">${ic("nf")}Notas fiscais${nfPendRec().length ? `<span class="n">${nfPendRec().length}</span>` : ""}</button><button class="nav-i" data-action="senha">${ic("lock")}Trocar senha</button><button class="nav-i" data-action="recuperacao">${ic("check")}Autenticador</button>`;
    if (S.espiar) { $("#sidenav").innerHTML = `<button class="nav-i on" data-action="nav" data-tab="notas">${ic("nf")}Notas fiscais${nfPendRec().length ? `<span class="n">${nfPendRec().length}</span>` : ""}</button><button class="nav-i" data-action="sairEspiar">${ic("voltar")}Voltar ao meu perfil</button>`; }
    $("#sideEu").innerHTML = `<span class="av s" style="background:#1E7F78">CT</span><div style="flex:1;min-width:0"><div>Contador</div><small>Notas fiscais</small></div><button class="btn ghost sm" data-action="sair">Sair</button>`;
    if (S.espiar) $("#sideEu").innerHTML = `<span class="av s" style="background:#1E7F78">CT</span><div style="flex:1;min-width:0"><div>Contador</div><small>só visualizar</small></div><button class="btn ghost sm" data-action="sairEspiar">Voltar</button>`;
    $("#tabbar").innerHTML = `<button class="on" data-action="nav" data-tab="notas">${ic("nf")}<span>Notas</span>${nfPendRec().length ? `<span class="bdg">${nfPendRec().length}</span>` : ""}</button><button data-action="senha">${ic("lock")}<span>Senha</span></button><button data-action="recuperacao">${ic("check")}<span>Autenticador</span></button><button data-action="sair">${ic("x")}<span>Sair</span></button>`;
    if (S.espiar) $("#tabbar").innerHTML = `<button class="on" data-action="nav" data-tab="notas">${ic("nf")}<span>Notas</span></button><button data-action="sairEspiar">${ic("voltar")}<span>Voltar ao meu</span></button>`;
    $("#top").innerHTML = `<div class="tt"><div class="sub">Dra. Lívia Horovitz</div><h1>Notas fiscais</h1></div>`;
    document.body.classList.add("modo-contador");
  }
  // quadradinho no "Tudo em aberto": resumo das notas fiscais
  function catSemData() {
    if (!S.notas || ehContador()) return ""; const arr = nfSemData().filter(n => !antigaNF(n)); if (!arr.length) return "";
    const nomes = arr.slice(0, 3).map(n => esc(primeiroNome(n.nome))).join(", ") + (arr.length > 3 ? ` +${arr.length - 3}` : "");
    return `<button class="cat cat-nf ty-lam" data-action="tile" data-tab="notas" data-k="nf" data-v="semdata"><span class="bol">${ic("cal", "sm")}</span><b>${arr.length}</b><span class="l">Aguardando data da consulta</span>
      <span class="nf-q"><span class="ant">pagaram e esperam a lâmina para agendar</span><span class="nf-nomes">${nomes}</span></span></button>`;
  }
  function catNF() {
    if (!S.notas) return "";
    const P = nfPendentes(), F = nfFaltam(), tot = P.length + F.length; if (!tot) return "";
    const X = ehContador() ? [] : nfSoCobrar().filter(n => !antigaNF(n));
    const Pn = P.filter(n => !antigaNF(n)), atr = Pn.filter(atrasadaNF).length, Fn = F.filter(n => !antigaNF(n) && !soFaltaData(n)).length, Sd = F.filter(n => !antigaNF(n) && soFaltaData(n)).length, ant = [...P, ...F].filter(antigaNF).length;
    const l = (n, t, c = "") => n ? `<span class="${c}"><b>${n}</b>${t}</span>` : "";
    return `<button class="cat cat-nf ty-pag" data-action="tile" data-tab="notas" data-k="nf" data-v="${F.length || X.length ? "faltam" : "emitir"}"><span class="bol">${ic("nf", "sm")}</span><b>${tot}</b><span class="l">Notas fiscais pendentes</span>
      <span class="nf-q">${l(Pn.length - atr, "com o contador, em dia")}${l(atr, "com o contador, atrasadas", "late")}${l(Fn, "equipe informar dados")}${l(Sd, "aguardando data da consulta")}${l(ant, "anteriores a outubro", "ant")}${l(X.length, "com o contador, mas cobrar e-mail/nascimento", "ant")}</span></button>`;
  }
  // aviso na tela Hoje da equipe: pedidos de nota sem dados completos
  function alertaNF() {
    // no Hoje só o dia a dia: de dezembro/2026 em diante (as anteriores ficam só em Notas fiscais)
    const arr = nfFaltam().filter(n => refNF(n) >= "2026-12-01"); if (!arr.length) return "";
    return `<section class="alerta-nf"><button class="ap-top" data-action="tile" data-tab="notas" data-k="nf" data-v="faltam">${ic("nf", "sm")}<b>${arr.length === 1 ? "1 nota fiscal" : arr.length + " notas fiscais"} sem dados completos</b><span class="ap-seta">${ic("seta", "sm")}</span></button>
      <p>${arr.slice(0, 3).map(n => `${esc(primeiroNome(n.nome))} (falta ${faltaNF(n).slice(0, 2).join(", ")})`).join(" · ")}${arr.length > 3 ? ` +${arr.length - 3}` : ""}. Complete para seguir para o contador.</p></section>`;
  }

  document.addEventListener("change", e => {
    if (e.target.id === "nfPor") { S.f.nfPor = e.target.value; render(true); const i = $("#nfBusca"); if (i) { i.focus(); const l = i.value.length; i.setSelectionRange(l, l); } return; }
    const f = e.target.closest && e.target.closest("form[data-form=pedirNota]"); if (!f) return;
    if (e.target.name === "procedimento") { const k = f.querySelector(".nf-kit"); if (k) k.hidden = !/kit/i.test(e.target.value); const b = f.querySelector("#nfVals"); if (b) b.innerHTML = botoesValorNF(e.target.value); }
    if (e.target.name === "outro") { const k = f.querySelector(".nf-pag"); if (k) k.hidden = !e.target.checked; }
  });
  document.addEventListener("input", async e => {
    if (e.target.id === "nfBusca") { S.f.nfBusca = e.target.value; const pos = e.target.selectionStart; render(true); const i = $("#nfBusca"); if (i) { i.focus(); i.setSelectionRange(pos, pos); } return; }
    if (!e.target.matches("[data-cep-nf]")) return;
    const c = so(e.target.value), f = e.target.closest("form"), onde = $("#cepNF"); if (c.length !== 8 || !f) { if (onde) onde.textContent = ""; return; }
    if (onde) onde.textContent = "buscando…";
    try { const r = await (await fetch(`https://viacep.com.br/ws/${c}/json/`)).json(); if (so(e.target.value) !== c) return;
      if (r.erro) { if (onde) onde.innerHTML = `<span class="sem-tel">CEP não encontrado, confira</span>`; return; }
      const set = (n, v) => { const i = f.querySelector(`[name=${n}]`); if (i && v && !i.value) i.value = v; };
      set("rua", r.logradouro); set("bairro", r.bairro); set("cidade", r.localidade); set("uf", r.uf);
      if (onde) onde.innerHTML = `${ic("check", "xs")}${esc([r.bairro, r.localidade + "/" + r.uf].filter(Boolean).join(", "))}`;
      const nm = f.querySelector("[name=numero]"); if (nm && !nm.value) nm.focus();
    } catch (er) { if (onde) onde.textContent = ""; }
  });

  /* ---------- Retornos ---------- */
  function vRetornos() {
    const f = fb(), feitos = S.tarefas.filter(t => t.tipo === "feedback" && t.status === "concluida").sort((a, b) => new Date(b.concluida_em) - new Date(a.concluida_em)).slice(0, 40);
    return `<div class="narrow"><p class="expl">Quem a Dra. precisa retornar. Ela tem ${CFG.prazoFeedbackHoras}h a partir do pedido; o anel em volta da foto mostra o tempo que resta. Depois de retornar, toque em <b>Retorno feito</b>.</p>
      <div class="page-acts"><button class="btn pri" data-action="novo" data-tipo="feedback">${ic("plus", "sm")}Pediu retorno</button></div>
      ${chips("retornos", [["pend", "Pendentes", f.length], ["feitos", "Feitos", null]])}
      ${S.f.retornos === "feitos" ? (feitos.length ? grupo(feitos) : `<div class="group">${vazio("Nenhum retorno feito ainda", "", "ret", false)}</div>`)
        : porUrgencia(f, `<div class="group">${vazio("Nenhum retorno pendente", "<span>Quando uma paciente pedir feedback, toque em ＋.</span>")}</div>`, t => linha(t, { limpo: true }))}</div>`;
  }

  /* ---------- Consultas ---------- */
  function vConsultas() {
    // "Agendadas" é só histórico: depois de agendada, o acompanhamento segue no sistema de agendamento
    const agendadas = S.tarefas.filter(t => t.tipo === "acompanhamento" && !t.so_lamina && (t.status === "concluida" || t.status === "agendada")).sort((a, b) => new Date(agendadaEm(b) || b.concluida_em) - new Date(agendadaEm(a) || a.concluida_em)).slice(0, 40);
    const E = { agendar: acAg().sort(porPrazo), pagar: acPagar(), dra: [...acLib(), ...acAnalise()], aguardando: acEspera().sort((a, b) => new Date(a.pago_em || a.data_ref) - new Date(b.pago_em || b.data_ref)), agendada: agendadas };
    if (!E[S.f.consultas]) S.f.consultas = E.agendar.length ? "agendar" : E.pagar.length ? "pagar" : "aguardando";
    const k = S.f.consultas;
    const TXT = { agendar: "A lâmina chegou e o pagamento está ok. Agende no sistema de agendamento e toque em Agendada.", pagar: "A lâmina chegou, mas falta pagamento. Quando ela pagar, toque em Pagou.",
      aguardando: "Pagaram a consulta e estão esperando a lâmina. Quando chegar, toque em Chegou.", dra: "Lâmina paga: a Dra. dá o retorno da análise.", agendada: "Últimas consultas agendadas. Daqui em diante o acompanhamento é no sistema de agendamento." };
    const VZ = { dra: "Nada com a Dra. agora", agendar: "Nada para agendar", pagar: "Nenhum pagamento pendente", aguardando: "Ninguém aguardando lâmina", agendada: "Nenhuma consulta agendada ainda" };
    return `<div class="narrow"><div class="page-acts"><button class="btn pri" data-action="novo" data-tipo="pagou">${ic("pag", "sm")}Pagou consulta</button>${souDra() ? `<button class="btn" data-action="novo" data-tipo="chegou">${ic("lam", "sm")}Lâmina chegou</button>` : ""}</div>
      ${chips("consultas", [["agendar", "Agendar", E.agendar.length], ["pagar", "Pagamento", E.pagar.length], ...(E.dra.length || k === "dra" ? [["dra", "Com a Dra.", E.dra.length]] : []), ["aguardando", "Aguardando lâmina", E.aguardando.length], ["agendada", "Agendadas", null]])}
      <p class="expl">${TXT[k]}</p>
      ${E[k].length ? (k === "agendar" ? porUrgencia(E[k], "", t => linha(t, { limpo: true })) : grupo(E[k], t => linha(t, { limpo: true }))) : `<div class="group">${vazio(VZ[k], "", "cal", k !== "agendada")}</div>`}</div>`;
  }

  /* ---------- Dúvidas ---------- */
  function vDuvidas() {
    const a = dvDra().sort(porPrazo), c = S.tarefas.filter(t => t.tipo === "duvida" && t.status === "concluida").sort((x, y) => new Date(y.concluida_em) - new Date(x.concluida_em)).slice(0, 30);
    if (S.f.duvidas !== "ok") S.f.duvidas = "dra";
    const arr = S.f.duvidas === "ok" ? c : a;
    return `<div class="narrow"><p class="expl">Pacientes com dúvida esperando a Dra. Ela responde pelo WhatsApp ou na consulta e depois toca em <b>Respondida</b>.</p>
      <div class="page-acts"><button class="btn pri" data-action="novo" data-tipo="duvida">${ic("plus", "sm")}Paciente com dúvida</button></div>
      ${chips("duvidas", [["dra", "Com a Dra.", a.length], ["ok", "Respondidas", null]])}
      ${arr.length ? grupo(arr, t => linha(t, { limpo: true })) : `<div class="group">${vazio(S.f.duvidas === "ok" ? "Nenhuma dúvida respondida ainda" : "Nenhuma dúvida esperando a Dra.", "", "duv", S.f.duvidas !== "ok")}</div>`}</div>`;
  }

  /* ---------- Pacotes ---------- */
  function linhaPacote(p) {
    const ks = pacotesDe(p.id), tot = ks.reduce((s, k) => s + k.qtd_laminas, 0), sl = saldoPaciente(p.id);
    const dots = ks.flatMap(k => Array.from({ length: k.qtd_laminas }, (_, i) => i < enviadas(k.id)));
    return `<div class="row ty-pac"><div class="ava ty-pac">${av(p.nome)}<span class="selo">${ic("box", "xs")}</span></div>
      <div class="mid"><button class="nm" data-action="ficha" data-id="${p.id}">${esc(p.nome)}</button><div class="st"><span class="k">${sl} de ${tot} ${plural(tot, "lâmina", "lâminas")}</span><span>${ks.length} ${plural(ks.length, "pacote", "pacotes")}</span></div>
      <div class="dots">${dots.map(x => `<i class="${x ? "" : "livre"}"></i>`).join("")}</div></div>
      <div class="acts">${sl ? `<button class="acao" data-action="usarLamina" data-id="${p.id}">Usar 1</button>` : `<span class="tag">usado</span>`}</div></div>`;
  }
  function vPacotes() {
    const ids = [...new Set(S.pacotes.map(k => k.paciente_id))].map(id => S.pacientes.find(p => p.id === id)).filter(Boolean);
    const com = ids.filter(p => saldoPaciente(p.id) > 0).sort((a, b) => norm(a.nome).localeCompare(norm(b.nome))), sem = ids.filter(p => !saldoPaciente(p.id));
    const disp = com.reduce((s, p) => s + saldoPaciente(p.id), 0);
    return `<div class="narrow"><p class="expl">Cada pacote tem ${CFG.laminasPorPacote} lâminas. Quando a Dra. registra que a lâmina chegou, ela desconta do pacote sozinha.</p>
      <div class="page-acts"><button class="btn pri" data-action="novo" data-tipo="pacote">${ic("plus", "sm")}Comprou pacote</button></div>
      <div class="stats"><div class="stat"><b class="num" data-count="${S.pacotes.length}">${S.pacotes.length}</b><span>${plural(S.pacotes.length, "pacote vendido", "pacotes vendidos")}</span></div>
        <div class="stat"><b class="num" data-count="${disp}">${disp}</b><span>${plural(disp, "lâmina disponível", "lâminas disponíveis")}</span></div>
        <div class="stat"><b class="num" data-count="${com.length}">${com.length}</b><span>${plural(com.length, "paciente com saldo", "pacientes com saldo")}</span></div></div>
      ${ids.length ? secT("Com lâminas", com.length) + (com.length ? grupo(com, linhaPacote) : `<div class="group">${vazio("Nenhum pacote com saldo", "", "box", false)}</div>`) + (sem.length ? secT("Já usados", sem.length) + grupo(sem, linhaPacote) : "")
        : `<div class="group" style="margin-top:16px">${vazio("Nenhum pacote vendido ainda", "<span>Quando uma paciente comprar, toque em Comprou pacote.</span>", "box", false)}</div>`}</div>`;
  }

  /* ---------- Pacientes ---------- */
  function filtrarPacientes(q, lim = 150) {
    const n = norm(q), d = so(q);
    if (!n) return S.pacientes.slice(0, lim);
    return S.pacientes.filter(p => norm(p.nome).includes(n) || (d.length >= 4 && so(p.telefone).includes(d))).slice(0, lim);
  }
  function situacao(pid) {
    const ts = S.tarefas.filter(t => t.paciente_id === pid && t.status !== "concluida");
    const out = [];
    ts.forEach(t => { if (t.tipo === "feedback") out.push(`<span class="tag ty ty-ret">retorno</span>`); else if (t.tipo === "duvida") out.push(`<span class="tag ty ty-duv">dúvida</span>`);
      else { const e = etapa(t); out.push(`<span class="tag ty ty-${TY[e]}">${{ aguardando: "aguardando lâmina", pagar: "pagamento", agendar: "agendar", agendada: "consulta marcada" }[e]}</span>`); } });
    const sl = saldoPaciente(pid); if (sl) out.push(`<span class="tag ty ty-pac">${sl} ${plural(sl, "lâmina", "lâminas")}</span>`);
    return out.slice(0, 3).join("");
  }
  const linhaPac = p => `<div class="row clk" data-action="ficha" data-id="${p.id}">${av(p.nome)}<div class="mid"><span class="nm">${esc(p.nome)}</span><div class="st">${waBtn(p)}${situacao(p.id)}</div></div><span class="chev">${ic("seta", "sm")}</span></div>`;
  function vPacientes() {
    const temPend = p => S.tarefas.some(t => t.paciente_id === p.id && t.status !== "concluida");
    const F = { todas: () => true, pend: temPend, pacote: p => saldoPaciente(p.id) > 0 || S.pacotes.some(k => k.paciente_id === p.id) };
    const cont = k => S.pacientes.filter(F[k]).length;
    if (!F[S.f.pac]) S.f.pac = "todas";
    const n = S.pacientes.length;
    const imps = [...S.importacoes].sort((a, b) => new Date(b.em) - new Date(a.em)), ult = imps[0];
    const topo = `<section class="pac-hero"><span class="orb o1"></span>
      <div class="ph-txt"><div class="lbl">Pacientes cadastradas</div><div class="big"><b class="num" data-count="${n}">${n.toLocaleString("pt-BR")}</b></div>
        ${ult ? `<button class="ult-imp" data-action="verImps">${ic("upload", "sm")}Última importação: ${fmtDH(ult.em)}${imps.length > 1 ? ` · ver ${imps.length}` : ""}</button>` : ""}</div>
      <div class="ph-bts"><button class="btn branco" data-action="nav" data-tab="importar">${ic("upload", "sm")}Importar do DS</button><button class="btn vidro" data-action="novo" data-tipo="paciente">${ic("plus", "sm")}Nova paciente</button></div></section>`;
    if (!n) return `<div class="narrow">${topo}<div class="group" style="margin-top:16px">${vazio("Nenhuma paciente ainda", `<p>Importe a planilha do sistema DS para começar. Leva poucos segundos.</p><button class="btn pri" data-action="nav" data-tab="importar">${ic("upload", "sm")}Importar do DS</button>`, "users", false)}</div></div>`;
    const q = S.busca, nq = norm(q), d = so(q);
    let arr = S.pacientes.filter(F[S.f.pac]);
    if (nq) arr = arr.filter(p => norm(p.nome).includes(nq) || (d.length >= 4 && so(p.telefone).includes(d)));
    const total = arr.length; arr = arr.slice(0, 150);
    let corpo;
    if (!arr.length) corpo = `<div class="group">${vazio("Ninguém encontrado", "<span>Confira a grafia ou busque pelo telefone.</span>", "search", false)}</div>`;
    else {
      let letra = "", h = "";
      arr.forEach(p => { const l = (norm(p.nome)[0] || "#").toUpperCase(); if (!q && l !== letra) { letra = l; h += `<div class="lt">${l}</div>`; } h += linhaPac(p); });
      corpo = `<div class="group">${h}</div>${total > 150 ? `<p class="expl">Mostrando 150 de ${total.toLocaleString("pt-BR")}. Digite o nome para encontrar as outras.</p>` : ""}`;
    }
    return `<div class="narrow">${topo}
      <div class="busca" style="margin-top:16px">${ic("search")}<input type="search" id="busca" placeholder="Buscar por nome ou telefone" value="${esc(q)}" autocomplete="off"/></div>
      ${chips("pac", [["todas", "Todas", n], ["pend", "Com pendência", cont("pend")], ["pacote", "Com pacote", cont("pacote")]])}
      ${q ? secT("Resultado", total) : ""}${corpo}</div>`;
  }

  /* ---------- Importar ---------- */
  function impSaem(r) {
    if (!r.completa && r.sobram) return `<div class="info">${ic("users", "sm")}<span>Esta planilha tem bem menos pacientes que o app (${r.total.toLocaleString("pt-BR")}). Parece não ser a lista completa do DS, então ninguém será tirado do app.</span></div>`;
    const n = r.sair.length + r.juntar.length; if (!n && !r.ficam.length) return "";
    const lin = (p, extra) => `<div class="row">${av(p.nome)}<div class="mid"><span class="nm">${esc(p.nome)}</span><div class="st"><span>${extra}</span></div></div></div>`;
    return `<details class="imp-saem"><summary>${n ? `<b>${n} ${plural(n, "paciente não está", "pacientes não estão")} mais no DS</b> e ${plural(n, "sai", "saem")} do app` : ""}${r.ficam.length ? `${n ? " · " : ""}${r.ficam.length} ${plural(r.ficam.length, "fica", "ficam")} por ter registros` : ""} <span class="muted">· ver quem</span></summary>
      <div class="group">${r.sair.map(p => lin(p, "sai · sem registros no app")).join("")}${r.juntar.map(j => lin(j.de, `sai · registros passam para ${esc(j.para.nome)}`)).join("")}${r.ficam.map(p => lin(p, "fica · tem registros e não achamos outro cadastro com o mesmo nome ou celular")).join("")}</div></details>`;
  }
  function vImportar() {
    const I = S.imp;
    let h = `<div class="narrow"><p class="expl">Exporte a lista de pacientes no sistema DS e envie o arquivo aqui. Entram nome, celular, e-mail, CPF, endereço e as demais colunas do DS, que aparecem na ficha da paciente. Quem já existe é atualizada, sem duplicar, e quem não está mais no DS sai do app. Os pedidos de nota fiscal sem CPF ou endereço são completados sozinhos.</p>
      <label class="drop" id="dropzone"><input type="file" id="arquivo" accept=".csv,.txt,.xlsx,.xls" hidden/><div class="bol">${ic("upload", "lg")}</div><b>Toque para escolher o arquivo</b><span>ou arraste aqui · .xls, .xlsx ou .csv</span></label>`;
    if (!I) return h + `</div>`;
    const opt = sel => `<option value="-1">(não importar)</option>` + I.headers.map((c, i) => `<option value="${i}" ${sel === i ? "selected" : ""}>${esc(c || "coluna " + (i + 1))}</option>`).join("");
    const r = analisarImport();
    h += secT("1 · Confira as colunas", null, `<span class="muted" style="text-transform:none;letter-spacing:0;font-weight:600">${esc(I.arquivo)}</span>`) + `<div class="card"><div class="map">
      <label>Nome completo<select data-map="nome">${opt(I.map.nome)}</select></label>
      <label>Celular / WhatsApp<select data-map="telefone">${opt(I.map.telefone)}</select></label><label>Telefone (reserva)<select data-map="telefone2">${opt(I.map.telefone2)}</select></label>
      <label>E-mail<select data-map="email">${opt(I.map.email)}</select></label></div></div>` +
      secT("2 · Resultado", r.total) + `<div class="tags-row"><span class="tag ok">${r.novas.length} ${plural(r.novas.length, "nova", "novas")}</span><span class="tag ty ty-con">${r.atualizar.length} já ${plural(r.atualizar.length, "cadastrada", "cadastradas")}</span>
        ${r.dup ? `<span class="tag">${r.dup} repetidas juntadas</span>` : ""}${r.sair.length + r.juntar.length ? `<span class="tag ty ty-pag">${r.sair.length + r.juntar.length} saem</span>` : ""}</div>
      ${impSaem(r)}
      <div class="group">${r.preview.map(x => `<div class="row">${av(x.nome)}<div class="mid"><span class="nm">${esc(x.nome)}</span><div class="st">${waTag(x)}</div></div><div class="acts">${x.sit.replace(/badge/g, "tag")}</div></div>`).join("")}</div>
      ${r.total > r.preview.length ? `<p class="expl">Prévia das primeiras ${r.preview.length} de ${r.total.toLocaleString("pt-BR")}.</p>` : ""}
      <div class="page-acts" style="margin-top:14px"><button class="btn pri" data-action="impConfirmar" ${r.novas.length + r.atualizar.length ? "" : "disabled"}>${ic("upload", "sm")}Importar ${(r.novas.length + r.atualizar.length).toLocaleString("pt-BR")} pacientes</button><button class="btn ghost" data-action="impCancelar">Cancelar</button></div></div>`;
    return h;
  }

  /* ---------- Folhas (sheets) ---------- */
  function abrirModal(html, tipo = "sheet", titulo = "") {
    $("#camada").innerHTML = `<div class="overlay" data-action="fechar"></div><div class="sheet ${tipo === "page" ? "page" : ""}" role="dialog" aria-modal="true" id="modalCard">
      <div class="sh-h"><h2>${titulo}</h2><button class="icon-btn" data-action="fechar" aria-label="Fechar">${ic("x")}</button></div>${html}</div>`;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const b = $("#modalCard .sh-b"), base = b && (b.querySelector(":scope > .form") || b.querySelector(":scope > .group") || b);
      if (base) [...base.children].slice(0, 12).forEach((el, i) => { el.style.setProperty("--d", (0.12 + i * 0.05) + "s"); el.classList.add("item-sobe"); });
    }
    const f = $("#modalCard .sh-b").querySelector("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=date]),textarea");
    if (f && tipo !== "page" && matchMedia("(min-width: 641px)").matches) f.focus();
  }
  function fecharModal() { $("#camada").innerHTML = ""; if (S.pendRender) render(); }
  const modalAberto = () => !!$("#modalCard");

  const picker = pid => {
    const p = pid ? pac(pid) : null;
    const rec = S.recentes.filter(id => id !== pid).map(id => S.pacientes.find(x => x.id === id)).filter(Boolean);
    return `<div class="picker campo"><span class="rot">Paciente</span>
      ${p ? `<div class="esc">${av(p.nome, "s")}<b>${esc(p.nome)}<small>${temTel(p) ? "com WhatsApp" : "sem WhatsApp"}</small></b><button type="button" class="btn ghost sm" data-action="trocarPac">Trocar</button></div>` :
        `<input type="text" class="pick-q" placeholder="Nome ou telefone da paciente" autocomplete="off"/>`}
      <input type="hidden" name="paciente_id" value="${pid || ""}"/><div class="opts hidden"></div>
</div>`;
  };
  const form = (tipo, corpo, botao = "Salvar") => `<form class="sh-form" data-form="${tipo}"><div class="sh-b"><div class="form">${corpo}</div></div>
    <div class="sh-f"><button class="btn pri big" type="submit">${ic("check", "sm")}${botao}</button></div></form>`;

  function modalNovo(tipo, pid) {
    const hoje = toDateInput(new Date());
    if (tipo === "menu") {
      const op = (t, icon, titulo, sub, ty) => `<button class="novo-i ty-${ty}" data-action="novo" data-tipo="${t}"><span class="bol">${ic(icon)}</span><b>${titulo}</b><span>${sub}</span></button>`;
      return abrirModal(`<div class="sh-b"><div class="novo-grid">
        ${op("feedback", "ret", "Pediu retorno", "A Dra. tem 72h", "ret")}${op("duvida", "duv", "Dúvida", "Avisar a Dra.", "duv")}
        ${op("pagou", "pag", "Pagou consulta", "Aguarda a lâmina", "pag")}${souDra() ? op("chegou", "lam", "Lâmina chegou", "Vai para agendar", "lam") : ""}
        ${op("pacote", "box", "Comprou pacote", `${CFG.laminasPorPacote} lâminas cada`, "pac")}${op("paciente", "user", "Nova paciente", "Cadastro rápido", "con")}<button class="novo-i ty-pag" data-action="pedirNota"><span class="bol">${ic("nf")}</span><b>Pedir nota fiscal</b><span>Vai para o contador</span></button><button class="novo-i ty-lam" data-action="envio"><span class="bol">${ic("send")}</span><b>Envio de kit</b><span>Endereço para os Correios</span></button></div></div>`, "sheet", "O que aconteceu?");
    }
    const M = {
      feedback: ["Pediu retorno", () => form("feedback", `${picker(pid)}
        <div class="info prazo">${ic("clock", "sm")}<span data-prazo-txt>${textoPrazo(Date.now())}</span><button type="button" class="btn ghost sm ajustar" data-action="ajustarData">${ic("edit", "sm")}Ajustar</button></div>
        <div class="ajuste hidden" data-ajuste><label>Quando a paciente pediu<input type="datetime-local" name="data_ref" value="${toLocalInput(new Date())}" max="${toLocalInput(new Date())}"/></label>
          <div class="quick"><button type="button" class="btn sm" data-action="quando" data-h="0">Agora</button><button type="button" class="btn sm" data-action="quando" data-h="-3">3h atrás</button><button type="button" class="btn sm" data-action="quando" data-h="-24">Ontem</button><button type="button" class="btn sm" data-action="quando" data-h="-48">2 dias atrás</button></div></div>
        <label>Observação (opcional)<input name="descricao" placeholder="Ex.: retorno com exames"/></label>`, "Cadastrar retorno")],
      duvida: ["Paciente com dúvida", () => form("duvida", `${picker(pid)}<label>Sobre o quê (opcional)<input name="descricao" placeholder="Ex.: dúvida sobre o manipulado"/></label>
        <div class="info">${ic("duv", "sm")}<span>A Dra. vê na lista dela, responde pelo WhatsApp e toca em <b>Respondida</b>.</span></div>`, "Avisar a Dra.")],
      pagou: ["Pagou consulta", () => form("pagou", `${picker(pid)}
        <label>Data do pagamento<input type="date" name="pago_em" value="${hoje}" required/></label>
        <div class="info">${ic("hour", "sm")}<span>Ela fica em <b>Aguardando lâmina</b>. Quando a lâmina chegar, a Dra. registra e a equipe agenda.</span></div>
        <label>Observação (opcional)<input name="descricao" placeholder="Ex.: valor, parcelas"/></label>`, "Salvar pagamento")],
      chegou: ["Lâmina chegou", () => form("chegou", `${picker(pid)}<label>Chegou em<input type="date" name="lamina_em" value="${hoje}" required/></label>
        <div data-ctx="chegou" class="form">${ctxChegou(pid)}</div><label>Observação (opcional)<input name="descricao"/></label>`, "Registrar lâmina")],
      pacote: ["Comprou pacote", () => form("pacote", `${picker(pid)}
        <div class="campo"><span class="rot">Quantidade</span><div class="stepper"><button type="button" class="btn" data-action="passo" data-d="-1" aria-label="Menos">−</button>
          <div class="qtd"><b data-lam>${CFG.laminasPorPacote} lâminas</b><small data-pac>1 pacote</small></div><input type="hidden" name="n" value="1"/>
          <button type="button" class="btn" data-action="passo" data-d="1" aria-label="Mais">${ic("plus", "sm")}</button></div></div>
        <div class="campo"><span class="rot">Como pagou</span>${pillsForma()}</div>
        <label>Data da compra<input type="date" name="data_compra" value="${hoje}" required/></label>
        <label>Observação (opcional)<input name="obs" placeholder="Ex.: NF emitida"/></label>`, "Salvar pacote")],
      paciente: ["Nova paciente", () => formPaciente()]
    };
    abrirModal(M[tipo][1](), "sheet", M[tipo][0]);
  }
  // Editar um registro já lançado: paciente, datas e observação (ou excluir)
  function modalEditar(id) {
    const t = S.tarefas.find(x => x.id === id); if (!t) return;
    const agora = toLocalInput(new Date());
    let corpo = `<input type="hidden" name="id" value="${t.id}"/>${picker(t.paciente_id)}`, titulo;
    if (t.tipo === "feedback" || t.tipo === "duvida") {
      titulo = t.tipo === "feedback" ? "Editar retorno" : "Editar dúvida";
      corpo += `<label>${t.tipo === "feedback" ? "Quando a paciente pediu o retorno" : "Quando avisou a Dra."}<input type="datetime-local" name="data_ref" value="${toLocalInput(t.data_ref)}" max="${agora}" required/></label>
        <p class="hint">${t.tipo === "feedback" ? `O prazo de ${CFG.prazoFeedbackHoras}h é recalculado a partir dessa data.` : `O prazo de ${CFG.prazoDuvidaHoras}h é recalculado a partir dessa data.`}</p>`;
    } else {
      titulo = "Editar consulta paga";
      if (t.pago_em) corpo += `<label>Data do pagamento<input type="date" name="pago_em" value="${toDateInput(t.pago_em)}" required/></label>`;
      if (laminaEm(t) && t.status !== "concluida") corpo += `<div class="pag-banner ${pendente(t) ? "" : "ok"}" data-pag-banner>${ic(pendente(t) ? "pag" : "check", "sm")}<b>${pendente(t) ? PAG[t.pagamento] : "Pagamento ok"}</b></div><label>Situação do pagamento<select name="pagamento" data-pag-sel>${[["pago", "Pago · marcar consulta"], ["acomp", "Pago · só a lâmina (não agendar)"], ["pendente_lamina", PAG.pendente_lamina], ["pendente_consulta", PAG.pendente_consulta], ["pendente_complemento", PAG.pendente_complemento]].map(([k, l]) => `<option value="${k}" ${(t.pagamento || "pago") === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>${vpCampo(t.valor_pago)}`;
      if (laminaEm(t)) corpo += `<label>A lâmina chegou em<input type="date" name="lamina_em" value="${laminaEm(t)}" required/></label>
        ${t.status !== "concluida" ? `<button type="button" class="btn voltar-lam" data-action="voltarLamina" data-id="${t.id}">${ic("reabrir", "sm")}A lâmina não chegou · voltar para Aguardando lâmina</button>
        <p class="hint">Use se marcou "Lâmina chegou" por engano. A consulta paga continua guardada.</p>` : ""}`;
    }
    corpo += `<label>Observação (opcional)<input name="descricao" value="${esc(t.descricao || "")}"/></label>
      <div style="text-align:center"><button type="button" class="btn sm ghost danger" data-action="excluir" data-tab="tarefas" data-id="${t.id}">${ic("trash", "sm")}${t.tipo === "acompanhamento" ? "Excluir a consulta paga (apaga o registro)" : "Excluir este registro"}</button></div>`;
    abrirModal(form("editar", corpo, "Salvar alterações"), "sheet", titulo);
  }
  function textoPrazo(ms) {
    const lim = ms + CFG.prazoFeedbackHoras * H, agora = Date.now() - ms < 60e3;
    return `${agora ? `Conta a partir de agora.` : `Pediu em <b>${fmtDH(ms)}</b>.`} A Dra. tem até <b>${fmtDH(lim)}</b>${lim < Date.now() ? ` <span class="tag late">vencido</span>` : ""}.`;
  }
  // O que acontece quando a lâmina chega, conforme a situação da paciente
  function ctxChegou(pid) {
    if (!pid) { const esp = acEspera().sort((a, b) => new Date(a.pago_em || a.data_ref) - new Date(b.pago_em || b.data_ref));
      return esp.length ? `<div class="campo"><span class="rot">Aguardando lâmina · toque no nome</span><div class="group">${esp.map(t => { const p = pac(t.paciente_id);
        return `<button type="button" class="row clk espera" data-action="pickEspera" data-id="${p.id}">${av(p.nome, "s")}<span class="mid"><span class="nm">${esc(p.nome)}</span><span class="st"><span>consulta paga ${t.pago_em ? fmtData(t.pago_em) : ""}</span>${formaTag(t.forma_pagamento)}</span></span><span class="chev">${ic("seta", "sm")}</span></button>`; }).join("")}</div></div>
        <p class="hint" style="margin:0">Não está na lista? Busque o nome acima.</p>` : `<p class="hint" style="margin:0">Escolha a paciente para ver a situação dela.</p>`; }
    const esp = abertas("acompanhamento").find(t => t.paciente_id === pid && etapa(t) === "aguardando");
    const k = pacoteLivre(pid);
    let pacote = k ? `<label class="check"><input type="checkbox" name="usar_pacote" checked/>Usar 1 lâmina do pacote (tem ${saldoPaciente(pid)})</label>` : "";
    const op = (v, t, sub, on) => `<label class="opcao"><input type="radio" name="pagamento" value="${v}" ${on ? "checked" : ""}/><span><b>${t}</b><small>${sub}</small></span></label>`;
    if (!ehDra()) pacote += `<p class="hint" style="margin:0">${ic("check", "xs")} Lançado pela equipe: se está pago, vai direto para você agendar, <b>sem passar pela Dra.</b></p>`;
    if (esp) return `<input type="hidden" name="vincular" value="${esp.id}"/><div class="info ok">${ic("check", "sm")}<span>Consulta paga${esp.pago_em ? " em " + fmtData(esp.pago_em) : ""}. A lâmina fica <b>ligada a essa consulta</b>.</span></div>
      <div class="campo"><span class="rot">Pagamento ok?</span><div class="opcoes">${op("pago", "Sim, está pago · marcar consulta", "Vai para Agendar", true)}${op("acomp", "Está pago · só a lâmina (acompanhamento)", "Não precisa agendar consulta")}
      ${op("pendente_complemento", "Falta complementar", "O prazo da consulta paga venceu")}${op("pendente_lamina", "Falta pagar a lâmina", "Só a lâmina")}${op("pendente_consulta", "Falta pagar nova consulta", "Não vale mais a consulta paga")}</div></div>${vpCampo()}${pacote}`;
    return `<div class="campo"><span class="rot">Situação do pagamento</span><div class="opcoes">${op("pago", "Está pago · dentro do acompanhamento", "Não precisa agendar consulta", true)}
      ${op("agendar", "Está pago · agendar consulta", "Vai para Agendar")}
      ${op("pendente_lamina", "Falta pagar a lâmina", "Depois de pagar, encerra (sem consulta)")}${op("pendente_complemento", "Falta complementar", "Depois de pagar, vai para Agendar")}
      ${op("pendente_consulta", "Falta pagar nova consulta", "Depois de pagar, vai para Agendar")}</div></div>${vpCampo()}${pacote}`;
  }
  function formPaciente(p = {}) {
    return form("paciente", `<input type="hidden" name="id" value="${p.id || ""}"/>
      <label>Nome completo<input name="nome" required value="${esc(p.nome || "")}"/></label>
      <label>Celular / WhatsApp<input name="telefone" inputmode="tel" placeholder="(21) 99999-9999" autocomplete="off" value="${esc(p.telefone ? fmtTelNF(p.telefone) : "")}"/></label>
      <label>E-mail<input type="email" name="email" value="${esc(p.email || "")}"/></label>
      <div class="two"><label>CPF<input name="cpf" inputmode="numeric" placeholder="000.000.000-00" autocomplete="off" value="${esc(fmtCPF(p.cpf || ""))}"/></label><label>Nascimento<input type="date" name="nascimento" value="${esc(p.nascimento || "")}"/></label></div>
      <div class="two"><label>CEP<input name="cep" inputmode="numeric" placeholder="00000-000" data-cep-nf value="${esc(p.cep ? fmtCep(p.cep) : "")}"/></label><label>Número<input name="numero" value="${esc(p.numero || "")}"/></label></div>
      <label>Rua<input name="rua" value="${esc(p.rua || "")}"/></label>
      <div class="two"><label>Complemento<input name="complemento" value="${esc(p.complemento || "")}"/></label><label>Bairro<input name="bairro" value="${esc(p.bairro || "")}"/></label></div>
      <div class="two"><label>Cidade<input name="cidade" value="${esc(p.cidade || "")}"/></label><label>UF<input name="uf" maxlength="2" value="${esc(p.uf || "")}"/></label></div>
      <label>Observações<textarea name="obs">${esc(p.obs || "")}</textarea></label>`, p.id ? "Salvar alterações" : "Cadastrar paciente");
  }

  // dados cadastrais (vindos do DS ou digitados) com botão de copiar
  function dadosFicha(p) {
    const end = [p.rua, p.numero, p.complemento, p.bairro].filter(Boolean).join(", "), cid = [p.cidade, p.uf].filter(Boolean).join(" / ");
    const lin = [["Celular", p.telefone ? fmtTelNF(p.telefone) : ""], ["E-mail", p.email], ["CPF", p.cpf ? fmtCPF(p.cpf) : ""], ["Nascimento", p.nascimento ? dataBR(p.nascimento) : ""], ["CEP", p.cep ? fmtCep(p.cep) : ""], ["Endereço", end], ["Cidade", cid]].filter(([, v]) => v);
    const ds = p.ds && typeof p.ds === "object" ? Object.entries(p.ds) : [];
    if (!lin.length && !ds.length) return "";
    const f = ([k, v]) => `<div class="nf-f"><span>${esc(k)}</span><b>${esc(v)}</b><button type="button" class="nf-cp" data-action="copiarNF" data-v="${esc(v)}">copiar</button></div>`;
    return secT("Dados cadastrais") + `<div class="nf-box">${lin.map(f).join("")}</div>` +
      (ds.length ? `<details class="ds-mais"><summary>Mais dados do DS (${ds.length})</summary><div class="nf-box">${ds.map(f).join("")}</div></details>` : "");
  }

  /* ---------- Ficha da paciente ---------- */
  function modalFicha(id) {
    const p = pac(id); usarRecente(id);
    const ks = pacotesDe(id), ls = S.laminas.filter(l => l.paciente_id === id), ts = S.tarefas.filter(t => t.paciente_id === id);
    const comp = ks.reduce((s, k) => s + k.qtd_laminas, 0), usadas = ks.reduce((s, k) => s + enviadas(k.id), 0);
    // Situação agora
    const agora = ts.filter(t => t.status !== "concluida").map(t => {
      if (t.tipo === "feedback") return ["ret", "ret", "Retorno pendente", t.prazo ? (atrasada(t) ? "atrasado " : "faltam ") + relTempo(new Date(t.prazo) - Date.now()) : ""];
      if (t.tipo === "duvida") return ["duv", "duv", "Dúvida com a Dra.", esc(String(t.descricao || "").slice(0, 70))];
      const e = etapa(t);
      return { aguardando: ["lam", "hour", "Aguardando lâmina", t.pago_em ? "consulta paga em " + fmtData(t.pago_em) : ""], pagar: ["pag", "pag", PAG[t.pagamento], "lâmina chegou " + fmtData(laminaEm(t))],
        agendar: ["con", "cal", "Agendar consulta", txtLamina(t)], agendada: ["con", "cal", "Agendada · aguardando consulta", "informado " + quandoCurto(agendadaEm(t))] }[e];
    }).filter(Boolean);
    if (comp - usadas > 0) agora.push(["pac", "box", `${comp - usadas} ${plural(comp - usadas, "lâmina disponível", "lâminas disponíveis")} no pacote`, `${ks.length} ${plural(ks.length, "pacote", "pacotes")} comprados`]);
    // Histórico
    const ev = [];
    const add = (quando, ty, icone, titulo, extra = "", acts = "") => { if (!quando) return; ev.push({ q: new Date(String(quando).length === 10 ? quando + "T12:00" : quando), ty, icone, titulo, extra, acts }); };
    const lixo = t => `<button class="btn sm ghost danger" data-action="excluir" data-tab="tarefas" data-id="${t.id}" data-pid="${id}" title="Excluir">${ic("trash", "sm")}</button>`;
    ks.forEach(k => add(k.data_compra, "pac", "box", `Comprou ${k.descricao || "pacote"} · ${k.qtd_laminas} lâminas`, formaTag(k.forma_pagamento),
      `<button class="btn sm ghost danger" data-action="excluir" data-tab="pacotes" data-id="${k.id}" data-pid="${id}" title="Excluir pacote">${ic("trash", "sm")}</button>`));
    ls.forEach(l => add(l.recebida_em || l.enviada_em, "lam", "lam", "Usou 1 lâmina do pacote"));
    ts.forEach(t => {
      const desc = t.descricao ? `<div class="bub">${esc(t.descricao)}</div>` : "";
      if (t.tipo === "feedback") {
        add(t.data_ref, "ret", "ret", "Pediu retorno", (t.status === "concluida" ? "" : tagPrazo(t)) + desc, t.status === "concluida" ? lixo(t) : `<button class="acao cheia ty-ret" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Retorno feito</button>` + lixo(t));
        if (t.status === "concluida") add(t.concluida_em, "ret", "check", "Retorno feito pela Dra.", "", `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>`);
      } else if (t.tipo === "duvida") {
        add(t.data_ref, "duv", "duv", "Dúvida", t.descricao ? `<div class="bub">${esc(t.descricao)}</div>` : "", (t.status === "concluida" ? "" : `<button class="acao cheia ty-duv" data-action="concluir" data-id="${t.id}">${ic("check", "sm")}Respondida</button>`) + lixo(t));
        if (t.status === "concluida") add(t.concluida_em, "duv", "check", "Dúvida respondida pela Dra.", "", `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>`);
      } else {
        const e = etapa(t);
        if (t.pago_em) add(t.pago_em, "pag", "pag", "Pagou a consulta", formaTag(t.forma_pagamento) + desc, lixo(t));
        if (laminaEm(t)) add(t.lamina_info_em || laminaEm(t), "lam", "lam", t.lamina_info_por === "dra" ? "Dra. informou: lâmina chegou" : "Lâmina chegou",
          `<span>chegou em ${fmtData(laminaEm(t))}</span>` + (t.pago_em && e !== "pagar" ? `<span class="tag ty ty-con">ligada à consulta paga em ${fmtData(t.pago_em)}</span>` : "") + (t.pacote_id ? `<span class="tag ty ty-pac">do pacote</span>` : "") + (e === "pagar" ? `<span class="tag soon">${PAG[t.pagamento]}</span>` : ""), t.pago_em ? "" : lixo(t));
        if (e === "feita") add(agendadaEm(t) || t.concluida_em, "con", "cal", "Consulta agendada", "", `<button class="btn sm ghost" data-action="reabrir" data-id="${t.id}">${ic("reabrir", "sm")}Reabrir</button>`);
      }
    });
    ev.sort((a, b) => b.q - a.q);
    const add6 = (t, icon, label, ty) => `<button class="add-i ty-${ty}" data-action="novo" data-tipo="${t}" data-pid="${id}"><span class="bol">${ic(icon, "sm")}</span>${label}</button>`;
    abrirModal(`<div class="sh-b">
      <div class="ficha-top">${av(p.nome, "xl")}<h2>${esc(p.nome)}</h2>${temTel(p) ? "" : `<p class="sem-tel">sem WhatsApp cadastrado</p>`}${p.email ? `<p>${esc(p.email)}</p>` : ""}
        <div class="ficha-bt">${p.telefone ? `<a class="btn wa" href="${waLink(p.telefone)}" target="_blank" rel="noopener">${ic("wa", "sm")}WhatsApp</a>` : ""}<button class="btn" data-action="frete" data-pid="${id}">${ic("box", "sm")}Frete</button><button class="btn" data-action="envio" data-pid="${id}">${ic("send", "sm")}Envio</button><button class="btn" data-action="editarPac" data-id="${id}">${ic("edit", "sm")}Editar</button>${ehDra() ? "" : `<button class="btn central-bt" data-action="abrirCentral" data-pid="${id}">${ic("wa", "sm")}Mensagens e agenda</button>`}</div></div>
      ${p.obs ? `<div class="info" style="margin-top:8px">${ic("edit", "sm")}<span style="white-space:pre-wrap">${esc(p.obs)}</span></div>` : ""}
      ${dadosFicha(p)}
      ${(() => { const cs = ts.filter(t => t.tipo === "acompanhamento").sort((a, b) => (a.status === "concluida") - (b.status === "concluida") || new Date(b.data_ref) - new Date(a.data_ref)).slice(0, 2);
        return cs.length ? secT("Jornada da consulta") + cs.map(jornada).join("") : ""; })()}
      ${secT("Agora", agora.length || null)}${agora.length ? `<div class="agora">${agora.map(([ty, icon, t, s]) => `<div class="it ty-${ty}"><span class="bol">${ic(icon, "sm")}</span><div><b>${t}</b><span>${s || ""}</span></div></div>`).join("")}</div>` : `<div class="info ok">${ic("check", "sm")}<span>Nada pendente com esta paciente.</span></div>`}
      ${secT("Registrar")}<div class="add-grid">${add6("feedback", "ret", "Retorno", "ret")}${add6("duvida", "duv", "Dúvida", "duv")}${add6("pagou", "pag", "Pagou", "pag")}${souDra() ? add6("chegou", "lam", "Lâmina", "lam") : ""}${add6("pacote", "box", "Pacote", "pac")}<button class="add-i ty-pag" data-action="pedirNota" data-pid="${id}"><span class="bol">${ic("nf", "sm")}</span>Nota fiscal</button></div>${notasDaPaciente(id)}
      ${ks.length ? secT("Lâminas do pacote", `${comp - usadas}/${comp}`) + `<div class="card"><div class="dots" style="margin-bottom:10px">${ks.flatMap(k => Array.from({ length: k.qtd_laminas }, (_, i) => `<i class="${i < enviadas(k.id) ? "" : "livre"}"></i>`)).join("")}</div>
        <table class="tbl"><tr><th>Pacote</th><th>Compra</th><th>Saldo</th></tr>${ks.map(k => `<tr><td>${esc(k.descricao || "Pacote")} ${formaTag(k.forma_pagamento)}</td><td>${fmtData(k.data_compra)}</td><td class="num">${saldoPacote(k)} de ${k.qtd_laminas}</td></tr>`).join("")}</table></div>` : ""}
      ${secT("Histórico", ev.length)}${ev.length ? `<ul class="tl">${ev.map(e => `<li class="${e.q > Date.now() + 60e3 ? "futuro" : ""}"><span class="pt ty-${e.ty}">${ic(e.icone, "sm")}</span><div><div class="t">${e.titulo}</div><div class="m">${e.q > Date.now() + 60e3 ? "marcada para " + diaHora(e.q) : fmtDH(e.q)}</div>${e.extra ? `<div class="ex">${e.extra}</div>` : ""}${e.acts ? `<div class="acts">${e.acts}</div>` : ""}</div></li>`).join("")}</ul>` : `<p class="expl">Nada registrado ainda.</p>`}
      <div style="margin-top:28px;text-align:center"><button class="btn ghost danger sm" data-action="excluir" data-tab="pacientes" data-id="${id}">${ic("trash", "sm")}Excluir paciente</button></div></div>`, "page", "Paciente");
    $("#modalCard").dataset.ficha = id;
  }

  /* ---------- Mais, Avisos e Busca ---------- */
  /* ---------- Materiais (PDFs da Dra.), guardados no app, sem link público ---------- */
  const NOMES_MAT = { "Cuidados-Saude-Feminina-Dra-Livia.pdf": "Cuidados com a saúde feminina", "Orientacoes-Dra-Livia.pdf": "Orientações para envio da lâmina" };
  const nomeMat = n => NOMES_MAT[n] || n.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ");
  const arqMat = n => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");
  async function abrirMateriais() {
    if (!DB.materiais) { abrirModal(`<div class="sh-b"><div class="info">${ic("lock", "sm")}<span>Os PDFs ficam guardados só no app oficial (com login). Abra pelo app no celular.</span></div></div>`, "sheet", "Materiais"); return; }
    abrirModal(`<div class="sh-b"><p class="expl" style="margin:0 0 10px">Ficam guardados só aqui no app (sem link público). Abra ou envie o arquivo pelo WhatsApp.</p><div id="matLista"><div class="info">Carregando…</div></div>
      <label class="btn pri mat-add">${ic("plus", "sm")}Adicionar PDF<input type="file" accept="application/pdf" id="matNovo" class="arq-oculto"/></label></div>`, "sheet", "Materiais");
    try { const fs = await DB.materiais.listar(); const el = $("#matLista"); if (!el) return;
      el.innerHTML = fs.length ? `<div class="group">${fs.map(f => `<div class="row mat-row"><div class="ava ty-duv"><span class="av" style="background:var(--cb);color:var(--c)">${ic("nf")}</span></div><div class="mid"><span class="nm">${esc(nomeMat(f.name))}</span><div class="st"><span>${f.metadata && f.metadata.size ? (f.metadata.size / 1048576).toFixed(1).replace(".", ",") + " MB · " : ""}atualizado ${quandoCurto(f.updated_at || f.created_at)}</span></div>
        <div class="mat-bts"><button class="btn sm" data-action="matAbrir" data-n="${esc(f.name)}">Abrir</button><button class="btn sm wa" data-action="matEnviar" data-n="${esc(f.name)}">${ic("wa", "sm")}Enviar</button><label class="btn sm">Trocar<input type="file" accept="application/pdf" data-mat-trocar="${esc(f.name)}" class="arq-oculto"/></label></div></div></div>`).join("")}</div>`
        : `<div class="info">${ic("nf", "sm")}<span>Nenhum PDF ainda. Toque em <b>Adicionar PDF</b>.</span></div>`;
    } catch (e) { const el = $("#matLista"); if (el) el.innerHTML = `<div class="info">⚠️ ${esc(e.message)}</div>`; }
  }
  async function subirMaterial(file, nome) {
    if (!file) return; if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { toast("Escolha um arquivo PDF"); return; }
    toast("Enviando o PDF…"); try { await DB.materiais.subir(nome || arqMat(file.name), file); toast("PDF guardado ✓"); abrirMateriais(); } catch (e) { toast("⚠️ " + e.message); }
  }
  document.addEventListener("change", e => {
    if (e.target.id === "matNovo") subirMaterial(e.target.files[0]);
    else if (e.target.dataset && e.target.dataset.matTrocar) { if (confirm("Trocar este PDF pela nova versão?")) subirMaterial(e.target.files[0], e.target.dataset.matTrocar); }
  });
  async function enviarMaterial(n) {
    try { const b = await DB.materiais.baixar(n), f = new File([b], n, { type: "application/pdf" });
      if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: nomeMat(n) }); return; }
      const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = n; document.body.appendChild(a); a.click(); a.remove(); toast("PDF baixado ✓ · anexe no WhatsApp");
    } catch (e) { if (e.name !== "AbortError") toast("⚠️ " + e.message); }
  }
  const PAGINA_ATEND = "https://of-s.github.io/DraLivia-Acompanhamento/atendimento/";
  function abrirMais() {
    const c = contagens(), it = (tab, icon, label, n, ty) => `<div class="row clk" data-action="nav" data-tab="${tab}"><div class="ava ty-${ty}"><span class="av" style="background:var(--cb);color:var(--c)">${ic(icon)}</span></div><div class="mid"><span class="nm">${label}</span></div>${n ? `<span class="tag late">${n}</span>` : `<span class="chev">${ic("seta", "sm")}</span>`}</div>`;
    const eDra = ehDraDeVerdade(), fotoMinha = eDra ? (CFG.fotoDra || "icones/logo.png") : (CFG.fotoEquipe || "icones/avatar-equipe.svg"), fotoOutra = eDra ? (CFG.fotoEquipe || "icones/avatar-equipe.svg") : (CFG.fotoDra || "icones/logo.png");
    const nPend = eDra ? acAg().length + acPagar().length : fb().length + dvDra().length;
    abrirModal(`<div class="sh-b">${S.espiar ? `<button class="espiar-mais on" data-action="sairEspiar"><img src="${fotoMinha}" alt=""/><span><b>Voltar ao meu perfil</b><small>sair da visualização ${S.espiar === "contador" ? "do Contador" : eDra ? "da Equipe" : "da Dra."}</small></span>${ic("seta", "sm")}</button>`
      : `<button class="espiar-mais" data-action="espiar"><img src="${fotoOutra}" alt=""/><span><b>${eDra ? "Ver o perfil da Equipe" : "Ver o perfil da Dra."}</b><small>${nPend ? `${nPend} ${plural(nPend, "pendência", "pendências")} ${eDra ? "com a equipe" : "com ela"}` : `nada pendente ${eDra ? "com a equipe" : "com ela"}`} · só visualizar</small></span>${ic("seta", "sm")}</button>
        <button class="espiar-mais" data-action="espiar" data-v="contador"><span class="av" style="width:46px;height:46px;border-radius:50%;background:#1E7F78;color:#fff;display:grid;place-items:center;font-weight:800;flex:none">CT</span><span><b>Ver a tela do Contador</b><small>${nfPendentes().length ? `${nfPendentes().length} ${plural(nfPendentes().length, "nota", "notas")} para ele emitir` : "nada para ele emitir"} · só visualizar</small></span>${ic("seta", "sm")}</button>`}<div class="group">${it("rotina", "lista", "Rotina do dia", rotinaHoje().faltam, "con")}${ehDra() ? "" : it("central", "wa", "Central de atendimento", 0, "con") + it("ponto", "clock", "Ponto", 0, "duv")}<div class="row clk" data-action="envio"><div class="ava ty-lam"><span class="av" style="background:var(--cb);color:var(--c)">${ic("send")}</span></div><div class="mid"><span class="nm">Envio de kit</span><div class="st"><span>endereço para a paciente confirmar e para os Correios</span></div></div><span class="chev">${ic("seta", "sm")}</span></div><div class="row clk" data-action="nomesPlanilha"><div class="ava ty-pag"><span class="av" style="background:var(--cb);color:var(--c)">${ic("nf")}</span></div><div class="mid"><span class="nm">Nomes para a planilha</span><div class="st"><span>sugestão de paciente na coluna C da planilha de notas</span></div></div><span class="chev">${ic("seta", "sm")}</span></div>${it("demandas", "send", "Pedidos para a equipe", 0, "ret")}${it("notas", "nf", "Notas fiscais", nfFaltam().length + nfPendentes().length, "pag")}${it("relatorio", "graf", "Relatório de consultas", 0, "con")}${it("retornos", "ret", "Retornos 72h", c.retornos.n, "ret")}${it("duvidas", "duv", "Dúvidas", c.duvidas.n, "duv")}${it("pacotes", "box", "Pacotes de lâminas", 0, "pac")}${it("importar", "upload", "Importar do DS", 0, "con")}${MODO === "supabase" && !S.espiar ? `<div class="row clk" data-action="recuperacao"><div class="ava ty-con"><span class="av" style="background:var(--cb);color:var(--c)">${ic("lock")}</span></div><div class="mid"><span class="nm">"Esqueci a senha" com autenticador</span><div class="st"><span>ativar para o perfil ${esc(S.eu || "")}</span></div></div><span class="chev">${ic("seta", "sm")}</span></div>` : ""}${MODO === "supabase" && !S.espiar ? `<div class="row clk" data-action="senha"><div class="ava ty-ret"><span class="av" style="background:var(--cb);color:var(--c)">${ic("lock")}</span></div><div class="mid"><span class="nm">Trocar senha</span><div class="st"><span>só do perfil ${esc(S.eu || "")}</span></div></div><span class="chev">${ic("seta", "sm")}</span></div>` : ""}<div class="row clk" data-action="frete"><div class="ava ty-pag"><span class="av" style="background:var(--cb);color:var(--c)">${ic("box")}</span></div><div class="mid"><span class="nm">Calcular frete</span><div class="st"><span>SuperFrete · só precisa do CEP</span></div></div><span class="chev">${ic("seta", "sm")}</span></div><div class="row clk" data-action="backup"><div class="ava ty-duv"><span class="av" style="background:var(--cb);color:var(--c)">${ic("baixar")}</span></div><div class="mid"><span class="nm">Cópia de segurança</span><div class="st"><span>baixa uma planilha com tudo · faça 1 vez por mês</span></div></div><span class="chev">${ic("seta", "sm")}</span></div>${MODO === "supabase" ? `<div class="row clk" data-action="sair"><div class="ava"><span class="av" style="background:var(--surface2);color:var(--muted)">${ic("x")}</span></div><div class="mid"><span class="nm">Sair</span><div class="st"><span>conectada como ${esc(S.eu)}</span></div></div><span class="chev">${ic("seta", "sm")}</span></div>` : ""}</div>
      ${MODO === "supabase" ? "" : secT("Mostrar o início como")}<div class="pills" ${MODO === "supabase" ? "hidden" : ""}>${[["equipe", "Equipe"], ["dra", "Dra. Lívia"]].map(([v, l]) => `<label class="pill"><input type="radio" name="visaoMais" value="${v}" ${(ehDra() ? "dra" : "equipe") === v ? "checked" : ""} data-action="visao" data-v="${v}"/><span>${ic(v === "dra" ? "dra" : "users", "sm")}${l}</span></label>`).join("")}</div>
      ${ehContador() ? "" : `${secT("Página para pacientes")}<div class="group"><a class="row clk" href="${PAGINA_ATEND}" target="_blank" rel="noopener"><div class="ava ty-duv"><span class="av" style="background:var(--cb);color:var(--c)">${ic("wa")}</span></div><div class="mid"><span class="nm">Página de atendimento</span><div class="st"><span>formulário da bio e do WhatsApp</span></div></div>${ic("seta", "sm")}</a>
        <div class="row clk" data-action="copiarLinkAtend"><div class="ava ty-con"><span class="av" style="background:var(--cb);color:var(--c)">${ic("send")}</span></div><div class="mid"><span class="nm">Copiar link da página</span><div class="st"><span>para mandar à paciente</span></div></div>${ic("seta", "sm")}</div>
        <div class="row clk" data-action="materiais"><div class="ava ty-pag"><span class="av" style="background:var(--cb);color:var(--c)">${ic("nf")}</span></div><div class="mid"><span class="nm">Materiais (PDFs)</span><div class="st"><span>orientações e cuidados · só no app</span></div></div>${ic("seta", "sm")}</div></div>`}
      ${secT("Aparência")}<div class="pills tres">${[["auto", "Automático"], ["claro", "Claro"], ["escuro", "Escuro"]].map(([v, l]) => `<label class="pill"><input type="radio" name="temaMais" value="${v}" ${S.tema === v ? "checked" : ""} data-action="tema" data-v="${v}"/><span>${l}</span></label>`).join("")}</div>
      ${MODO === "artefato" ? "" : `${secT("Ícone na tela do celular")}<div class="group">${S.instalar ? `<div class="row clk" data-action="instalar"><div class="ava ty-con"><span class="av" style="background:var(--cb);color:var(--c)">${ic("plus")}</span></div><div class="mid"><span class="nm">Instalar o app</span><div class="st"><span>abre em tela cheia, como um aplicativo</span></div></div></div>` :
        `<div class="row"><div class="ava ty-con"><span class="av" style="background:var(--cb);color:var(--c)">${ic("upload")}</span></div><div class="mid"><span class="nm">No iPhone (Safari)</span><div class="st"><span>Compartilhar ⬆️ → "Tela de Início"</span></div></div></div>
         <div class="row"><div class="ava ty-con"><span class="av" style="background:var(--cb);color:var(--c)">${ic("menu")}</span></div><div class="mid"><span class="nm">No Android (Chrome)</span><div class="st"><span>menu ⋮ → "Adicionar à tela inicial"</span></div></div></div>`}</div>`}</div>`, "sheet", "Mais");
  }
  // Histórico de importações do DS, com opção de desfazer uma importação inteira
  function abrirImportacoes() {
    const imps = [...S.importacoes].sort((a, b) => new Date(b.em) - new Date(a.em));
    const item = (m, i) => { const n = S.pacientes.filter(p => p.importacao_id === m.id).length;
      return `<div class="row imp"><div class="ava ty-con"><span class="av" style="background:var(--cb);color:var(--c)">${ic("upload")}</span></div>
        <div class="mid"><span class="nm">${fmtDH(m.em)}${i === 0 ? ` <span class="tag ty ty-con">última</span>` : ""}</span>
          <div class="st"><span>${esc(m.arquivo || "arquivo")}</span>${m.por ? `<span>· ${esc(m.por)}</span>` : ""}</div>
          <div class="st"><span class="tag ok">${(m.novas || 0).toLocaleString("pt-BR")} novas</span><span class="tag">${(m.atualizadas || 0).toLocaleString("pt-BR")} atualizadas</span></div>
          <button class="btn sm danger" style="margin-top:10px" data-action="excluirImp" data-id="${m.id}" ${n ? "" : "disabled"}>${n ? "Excluir esta importação" : "Nenhuma paciente desta importação"}</button></div></div>`; };
    abrirModal(`<div class="sh-b"><p class="expl" style="margin-top:0">Cada vez que a base do DS é importada, as pacientes que já existem são atualizadas por cima, sem duplicar. <b>Excluir uma importação</b> remove só as pacientes que entraram nela pela primeira vez.</p>
      ${imps.length ? `<div class="group">${imps.map(item).join("")}</div>` : vazio("Nenhuma importação ainda", "", "upload", false)}</div>`, "sheet", "Importações");
  }
  function abrirAvisos() {
    const a = avisos();
    abrirModal(`<div class="sh-b">${a.length ? `<p class="expl" style="margin-top:0">${ehDra() ? "Retornos e dúvidas que pedem sua atenção, e quem pagou (só para você saber: a equipe agenda)." : "Pagamentos pendentes (com o que falta), lâminas que a Dra. registrou e consultas fora do prazo."}</p>${grupo(a)}` : vazio("Nenhum aviso", "<span>Quando a Dra. registrar uma lâmina ou responder uma dúvida, aparece aqui.</span>", "sino")}</div>`, "sheet", "Avisos");
  }
  function abrirPaleta() {
    $("#camada").innerHTML = `<div class="overlay" data-action="fechar"></div><div class="palette" id="palette" role="dialog" aria-modal="true">
      <div class="in">${ic("search")}<input id="palQ" placeholder="Nome ou telefone" autocomplete="off"/></div><div class="res" id="palRes"></div>
      <div class="rod">Enter abre a ficha · Esc fecha</div></div>`;
    S.palSel = 0; pintarPaleta(""); $("#palQ").focus();
  }
  function pintarPaleta(q) {
    const arr = q.trim() ? filtrarPacientes(q, 8) : S.recentes.map(id => S.pacientes.find(p => p.id === id)).filter(Boolean);
    S.palArr = arr; S.palSel = Math.min(S.palSel, Math.max(0, arr.length - 1));
    $("#palRes").innerHTML = arr.length ? (q.trim() ? "" : `<div class="sec-t" style="margin:6px 8px">Recentes</div>`) + arr.map((p, i) => `<div class="it ${i === S.palSel ? "sel" : ""}" data-action="ficha" data-id="${p.id}">${av(p.nome, "s")}<div><b>${esc(p.nome)}</b><span>${temTel(p) ? "com WhatsApp" : "sem WhatsApp"}</span></div></div>`).join("")
      : `<div class="expl" style="padding:8px 10px">${q.trim() ? "Ninguém encontrado." : "Digite para buscar entre " + S.pacientes.length.toLocaleString("pt-BR") + " pacientes."}</div>`;
  }

  // "Depois": a paciente vai para o fim da fila do cartão (a lista não muda)
  // Navegar no cartão "Próxima" sem resolver nada (setas ‹ › e arrastar no modo visualizar)
  function navFoco(d) {
    const ids = S.focoFila || [], f = $(".foco[data-foco]"); if (ids.length < 2 || !f) return;
    const i = Math.max(0, ids.indexOf(f.dataset.foco)), alvo = ids[(i + d + ids.length) % ids.length];
    S.pulados = (S.pulados || []).filter(x => x !== alvo); S.focoAnt = alvo; S.focoChega = true;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return render(true);
    f.classList.add(d > 0 ? "pulando" : "voltando"); setTimeout(() => render(true), 230);
  }
  function pularFoco() {
    const f = $(".foco[data-foco]"); if (!f) return;
    S.pulados = [...(S.pulados || []), f.dataset.foco];
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return render(true);
    f.classList.add("pulando"); setTimeout(() => render(true), 260);
  }

  // Cópia de segurança: uma planilha com todas as abas (pacientes, consultas, pacotes, rotina, pedidos)
  async function exportarTudo(btn) {
    try {
      toast("Preparando a cópia…");
      if (!window.XLSX) await carregarScript("vendor/xlsx-0.18.5.full.min.js").catch(() => carregarScript("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"));
      await carregar();
      const nome = id => (S.pacientes.find(p => p.id === id) || {}).nome || "";
      const comNome = arr => arr.map(r => { const o = { paciente: r.paciente_id ? nome(r.paciente_id) : undefined, ...r }; if (o.paciente === undefined) delete o.paciente; return o; });
      const wb = XLSX.utils.book_new();
      const aba = (titulo, arr) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(arr.length ? arr.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : v]))) : [{ vazio: "" }]), titulo);
      aba("Pacientes", S.pacientes); aba("Retornos e consultas", comNome(S.tarefas)); aba("Pacotes", comNome(S.pacotes)); aba("Lâminas", comNome(S.laminas));
      aba("Rotina", S.rotina); aba("Pedidos da Dra", S.demandas); aba("Importações", S.importacoes);
      XLSX.writeFile(wb, `copia-consultorio-${ymd(new Date())}.xlsx`);
      toast("Cópia baixada ✓ · guarde num lugar seguro");
    } catch (e) { toast("⚠️ Não foi possível gerar a cópia: " + e.message); }
  }

  /* ---------- Frete (SuperFrete): só o CEP, nada fica guardado ---------- */
  const lerLS = (k, def) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } };
  const gravarLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
  const fmtCep = v => { const c = so(v).slice(0, 8); return c.length > 5 ? c.slice(0, 5) + "-" + c.slice(5) : c; };
  const reais = n => n == null ? "" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  /* ---------- Envio do kit (a paciente paga a análise; vai o kit de coleta): dados para a paciente confirmar e para o grupo dos Correios ---------- */
  const OPC_LAM = [["1pix", "1 análise", "Unitário · R$ 250,00 no Pix"], ["1cartao", "1 análise", "Unitário · R$ 300,00 no cartão (até 2x)"], ["3pix", "3 análises", "Econômico · R$ 660,00 somente Pix"]];
  // junta o que tem na ficha com o que veio no último pedido de nota (o que estiver vazio na ficha)
  function dadosEnvio(pid) {
    const p = pac(pid) || {}, u = ultimaNF(pid) || {}, o = {};
    ["nome", "cpf", "cep", "rua", "numero", "complemento", "bairro", "cidade", "uf"].forEach(k => { o[k] = (p[k] || u[k] || "").toString().trim(); });
    o.nome = p.nome || u.nome || "";
    const falta = [!so(o.cpf) && "CPF", !o.rua && "rua", !o.numero && "número", !so(o.cep) && "CEP", !o.bairro && "bairro", !o.cidade && "cidade", !o.uf && "estado"].filter(Boolean);
    return { ...o, falta, end: [o.rua && `${o.rua}${o.numero ? ", " + o.numero : ""}${o.complemento ? " - " + o.complemento : ""}`].filter(Boolean).join("") };
  }
  const linhasEnvio = (d, negrito, soPreenchidos) => { const b = t => negrito ? `*${t}:*` : `${t}:`;
    return [["Nome", d.nome], ["CPF", fmtCPF(d.cpf)], ["Endereço", d.end], ["CEP", d.cep ? fmtCep(d.cep) : ""], ["Bairro", d.bairro], ["Cidade", d.cidade], ["Estado", (d.uf || "").toUpperCase()]]
      .filter(([, v]) => !soPreenchidos || v).map(([t, v]) => `${b(t)} ${v || "—"}`).join("\n"); };
  const opcLam = k => OPC_LAM.find(o => o[0] === k) || OPC_LAM[0];
  // já conversou com a paciente: vai direto ao ponto, só para ela confirmar (e mandar o que falta)
  const PED_ENV = { "1pix": ["Unitário · 1 análise", "R$ 250,00 no Pix", "1 kit"], "1cartao": ["Unitário · 1 análise", "R$ 300,00 no cartão (até 2x)", "1 kit"], "3pix": ["Econômico · 3 análises", "R$ 660,00 no Pix", "3 kits"] };
  function msgEnvioPaciente(d, k) { const [pac_, val, kits] = PED_ENV[k] || PED_ENV["1pix"], nome = primeiroNome(d.nome);
    const dados = linhasEnvio(d, true, true);
    const falta = d.falta.length ? `\n\nPor favor, me envie também: *${listaE(d.falta.map(x => x === "número" ? "número da casa/apartamento" : x))}*.` : "";
    return `${nome ? nome + ", p" : "P"}oderia confirmar os dados para o envio ${kits === "1 kit" ? "do seu kit" : "dos seus kits"} de coleta?\n\n📍 *Seus dados*\n${dados}${falta}\n\n🧾 *Seu pedido*\n*Pacote:* ${pac_}\n*Valor:* ${val}\n*Quantidade:* ${kits}\n\nA pessoa responsável pelo envio fará contato com você.`; }
  const msgEnvioCorreios = (d, k) => `${linhasEnvio(d, false)}\nQuantidade: ${k === "3pix" ? "3 kits" : "1 kit"}`;
  function modalEnvio(pid) {
    abrirModal(`<form class="sh-form" data-form="envio"><div class="sh-b"><div class="form">
      ${picker(pid)}
      <div class="campo"><span class="rot">O que ela comprou</span><div class="env-ops">${OPC_LAM.map(([k, q, v], i) => `<label class="opcao"><input type="radio" name="opc" value="${k}" ${i === 0 ? "checked" : ""}/><span><b>${q}</b><small>${v}</small></span></label>`).join("")}</div></div>
      <div id="envRes">${pid ? "" : `<p class="dica-f">Escolha a paciente para ver os dados.</p>`}</div>
    </div></div><div class="sh-f env-f" id="envF" hidden></div></form>`, "sheet", "Envio de kit");
    if (pid) pintarEnvio($("#modalCard form[data-form=envio]"));
  }
  function pintarEnvio(f) {
    const res = f && f.querySelector("#envRes"), pe = f && f.querySelector("#envF"); if (!res) return;
    const fd = new FormData(f), pid = fd.get("paciente_id"), k = fd.get("opc") || "1pix";
    if (!pid) { res.innerHTML = `<p class="dica-f">Escolha a paciente para ver os dados.</p>`; pe.hidden = true; return; }
    const d = dadosEnvio(pid), p = pac(pid), m = msgEnvioPaciente(d, k);
    S.envio = { pac: m, cor: msgEnvioCorreios(d, k) };
    res.innerHTML = `${d.falta.length ? `<div class="env-falta">${ic("duv", "sm")}<span>Falta na ficha: <b>${d.falta.join(", ")}</b>. Pergunte à paciente ou <button type="button" class="lnk" data-action="editarPac" data-id="${pid}">completar a ficha</button>.</span></div>` : ""}
      <div class="ma-prev"><pre>${esc(m)}</pre></div>
      <button type="button" class="lnk env-copiar" data-action="copiarEnvio" data-k="pac">${ic("check", "xs")}copiar esta mensagem</button>
      <p class="dica-f">1) Mande para a paciente confirmar. 2) Depois que ela confirmar, toque em <b>Correios</b> e cole no grupo. Se ela corrigir algo, atualize em <b>Editar</b> na ficha.</p>`;
    pe.hidden = false;
    pe.innerHTML = `${temTel(p) ? `<a class="btn pri big" href="${waTexto(p.telefone, m)}" target="_blank" rel="noopener">${ic("wa", "sm")}Mandar para confirmar</a>` : `<button type="button" class="btn pri big" data-action="copiarEnvio" data-k="pac">${ic("check", "sm")}Copiar mensagem</button>`}
      <button type="button" class="btn big" data-action="copiarEnvio" data-k="cor">${ic("box", "sm")}Correios</button>`;
  }
  function modalFrete(pid) {
    if (CFG.freteModo !== "api") return modalFreteAtalho(pid);
    const pk = lerLS("livia_frete_pacote", CFG.fretePacote), destino = lerLS("livia_frete_destino", CFG.freteCepDestino || "");
    abrirModal(`<form class="sh-form" data-form="frete"><div class="sh-b"><div class="form">
      ${picker(pid)}
      <label>CEP da paciente (de onde ela vai enviar o kit)<input name="cep_paciente" inputmode="numeric" autocomplete="off" placeholder="00000-000" required maxlength="9" data-cep/></label>
      <p class="cep-onde" id="cepOnde"></p>
      <button type="button" class="lnk frete-mais-bt" data-action="freteMais">${ic("edit", "xs")}Destino: Caixa Postal da Dra. · CEP ${esc(fmtCep(destino))} · pacote</button>
      <div id="freteMais" ${destino ? "hidden" : ""} class="frete-mais">
        <label>CEP de destino (Caixa Postal da Dra.)<input name="cep_dest" inputmode="numeric" value="${esc(fmtCep(destino))}" placeholder="00000-000" maxlength="9" data-cep/></label>
        <div class="frete-pk"><label>Peso (kg)<input name="peso" type="number" step="0.01" min="0.01" value="${pk.peso}"/></label><label>Altura (cm)<input name="altura" type="number" min="1" value="${pk.altura}"/></label>
        <label>Largura (cm)<input name="largura" type="number" min="1" value="${pk.largura}"/></label><label>Compr. (cm)<input name="comprimento" type="number" min="1" value="${pk.comprimento}"/></label></div>
        <p class="dica-f">Fica salvo neste aparelho para as próximas vezes.</p>
      </div>
      <div id="freteRes"></div>
      <p class="dica-f">Calcula quanto a paciente paga para mandar o kit até a Caixa Postal da Dra. Só precisa do CEP dela, e ele não fica guardado no app.</p>
    </div></div><div class="sh-f"><button class="btn pri big" type="submit">${ic("box", "sm")}Calcular frete</button></div></form>`, "sheet", "Calcular frete");
    if (matchMedia("(min-width: 641px)").matches) { const c = $("[name=cep_paciente]"); if (c) c.focus(); }
  }
  // Atalho (sem token da SuperFrete): copia o CEP, abre a calculadora da SuperFrete e monta a mensagem com os valores digitados
  const SERV_FRETE = [["mini", "Mini Envios"], ["pac", "PAC"], ["sedex", "SEDEX"]];
  function modalFreteAtalho(pid) {
    const pk = lerLS("livia_frete_pacote", CFG.fretePacote), destino = fmtCep(CFG.freteCepDestino || "");
    abrirModal(`<form class="sh-form" data-form="frete"><div class="sh-b"><div class="form">
      ${picker(pid)}
      <label>CEP da paciente (de onde ela vai enviar o kit)<input name="cep_paciente" inputmode="numeric" autocomplete="off" placeholder="00000-000" required maxlength="9" data-cep/></label>
      <p class="cep-onde" id="cepOnde"></p>
      <div class="frete-passos">
        <div class="fp"><b>1</b><span>Toque no botão roxo: o CEP da paciente é copiado e a SuperFrete abre. Vá em <b>Calcular</b>.</span></div>
        <div class="fp"><b>2</b><span>Origem: cole o CEP da paciente. Destino: <button type="button" class="lnk" data-action="copiarCep" data-cep="${so(destino)}">${destino} ${ic("check", "xs")}copiar</button> (Caixa Postal da Dra.). Pacote: ${String(pk.peso).replace(".", ",")} kg · ${pk.comprimento}×${pk.largura}×${pk.altura} cm.</span></div>
        <div class="fp"><b>3</b><span>Volte aqui e digite os valores que apareceram:</span></div>
      </div>
      <div class="frete-val">${SERV_FRETE.map(([k, l]) => `<div class="fv"><span>${l}</span><label>R$<input name="p_${k}" inputmode="decimal" placeholder="0,00" data-fv/></label><label>dias<input name="d_${k}" inputmode="numeric" placeholder="—" data-fv/></label></div>`).join("")}</div>
      <div id="freteRes"></div>
      <p class="dica-f">O CEP da paciente não fica guardado no app.</p>
    </div></div><div class="sh-f"><button class="btn pri big" type="submit">${ic("box", "sm")}Copiar CEP e abrir a SuperFrete</button></div></form>`, "sheet", "Calcular frete");
  }
  function mensagemFrete(f) {
    const fd = new FormData(f), p = fd.get("paciente_id") ? pac(fd.get("paciente_id")) : null;
    const num = v => { const n = parseFloat(String(v || "").replace(/\./g, "").replace(",", ".")); return isNaN(n) ? null : n; };
    const ops = SERV_FRETE.map(([k, l]) => ({ nome: l, preco: num(fd.get("p_" + k)), prazo: parseInt(fd.get("d_" + k)) || null })).filter(o => o.preco != null);
    const res = $("#freteRes"); if (!res) return;
    if (!ops.length) { res.innerHTML = ""; return; }
    const linhas = ops.map(o => `• ${o.nome}: ${reais(o.preco)}${o.prazo ? ` (até ${o.prazo} ${plural(o.prazo, "dia útil", "dias úteis")})` : ""}`).join("\n");
    const texto = `Olá${p ? ", " + primeiroNome(p.nome) : ""}! Para enviar o kit do seu CEP até a Caixa Postal da Dra. Lívia pelos Correios, o frete fica:\n${linhas}\nQual opção você prefere?`;
    S.freteTexto = texto;
    res.innerHTML = `<div class="frete-msg"><pre>${esc(texto)}</pre><div class="frete-bts"><button type="button" class="btn" data-action="copiarFrete">${ic("check", "sm")}Copiar mensagem</button>
      ${p && temTel(p) ? `<a class="btn wa" href="${waTexto(p.telefone, texto)}" target="_blank" rel="noopener">${ic("wa", "sm")}Enviar no WhatsApp</a>` : ""}</div></div>`;
  }
  document.addEventListener("input", e => { if (e.target.matches("[data-fv]")) mensagemFrete(e.target.form); });
  // pedido de nota: ao digitar o nome, sugere o cadastro da paciente (só puxa os dados pessoais)
  const tokNome = t => norm(t).split(/\s+/).filter(w => w.length >= 2 && !["de", "da", "do", "dos", "das", "e"].includes(w));
  function sugerirPac(nome) {
    const q = tokNome(nome); if (q.length < 1 || norm(nome).length < 3) return [];
    return S.pacientes.map(p => { const w = tokNome(p.nome); if (!w.length || !w[0].startsWith(q[0]) && !q[0].startsWith(w[0])) return null;
      const sc = q.filter(t => w.some(x => x.startsWith(t) || t.startsWith(x))).length; return sc >= Math.min(2, q.length) ? [sc + (norm(p.nome) === norm(nome) ? 10 : 0), p] : null; })
      .filter(Boolean).sort((a, b) => b[0] - a[0]).slice(0, 5).map(x => x[1]);
  }
  document.addEventListener("input", e => {
    if (!e.target.matches("[data-nf-nome]")) return;
    const box = document.getElementById("nfSug"); if (!box) return;
    const ps = sugerirPac(e.target.value);
    box.innerHTML = ps.length ? `<span class="nf-sug-t">Puxar dados do cadastro:</span>` + ps.map(p => `<button type="button" class="nf-sug-i" data-action="nfPuxarPac" data-id="${p.id}"><b>${esc(p.nome)}</b><small>${[p.telefone ? fmtTelNF(p.telefone) : "", p.cpf ? "CPF " + fmtCPF(p.cpf) : ""].filter(Boolean).join(" · ") || "sem dados"}</small></button>`).join("") : "";
  });
  function puxarPacNF(form, p) {
    const set = (n, v) => { const i = form.querySelector(`[name=${n}]`); if (i && v) i.value = v; };
    set("paciente_id", p.id); set("nome_nota", nomeBonito((form.querySelector("[name=nome_nota]") || {}).value, p.nome)); set("cpf", fmtCPF(p.cpf || "")); set("nascimento", p.nascimento); set("email", p.email); set("telefone", p.telefone ? fmtTelNF(p.telefone) : "");
    set("cep", p.cep ? fmtCep(p.cep) : ""); ["rua", "numero", "complemento", "bairro", "cidade", "uf"].forEach(k => set(k, p[k]));
    const box = form.querySelector("#nfSug"); if (box) box.innerHTML = `<span class="nf-lig">${ic("check", "xs")}Dados puxados do cadastro de ${esc(p.nome)}</span>`;
    toast("✓ Nome completo e dados do cadastro preenchidos · confira e salve");
  }
  // Lista de nomes para a planilha de notas (aba "Pacientes" + sugestão na coluna C). Só o nome sai do app.
  const nomesPlanilha = () => [...new Set(S.pacientes.map(p => String(p.nome || "").replace(/\s+/g, " ").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  function modalNomesPlanilha() {
    const n = nomesPlanilha().length, passo = (i, t) => `<li><b>${i}</b><span>${t}</span></li>`;
    abrirModal(`<div class="sh-b"><div class="form">
      <p class="expl" style="margin:0">Ao digitar na coluna C, a planilha sugere as pacientes cadastradas. Vão para a planilha <b>só os nomes</b>: CPF, endereço e celular continuam só no app.</p>
      <button class="btn pri" data-action="copiarNomes" style="width:100%">${ic("lista", "sm")}Copiar ${n.toLocaleString("pt-BR")} nomes</button>
      <div class="campo"><span class="rot">Primeira vez (no computador)</span><ol class="np-passos">
        ${passo(1, `Na planilha, crie uma aba chamada <b>Pacientes</b> (o <b>+</b> lá embaixo).`)}
        ${passo(2, `Clique na célula <b>A1</b> e cole (<b>Ctrl+V</b>).`)}
        ${passo(3, `Vá para a aba do mês e clique na letra <b>C</b> (seleciona a coluna toda).`)}
        ${passo(4, `Menu <b>Dados → Validação de dados → Adicionar regra</b>. Em Critérios escolha <b>Menu suspenso (de um intervalo)</b> e escreva <b>Pacientes!A:A</b>.`)}
        ${passo(5, `Em <b>Opções avançadas</b>, marque <b>Mostrar um aviso</b> (assim aceita paciente nova que ainda não está no app) → <b>Concluído</b>.`)}
        ${passo(6, `Repita os passos 3 a 5 nas outras abas de mês.`)}</ol></div>
      <div class="campo"><span class="rot">Para atualizar a lista (depois de importar do DS)</span><ol class="np-passos">
        ${passo(1, `Toque em <b>Copiar nomes</b> aqui.`)}
        ${passo(2, `Na aba <b>Pacientes</b>, clique na letra <b>A</b>, apague (<b>Delete</b>), clique em <b>A1</b> e cole.`)}</ol></div>
    </div></div>`, "sheet", "Nomes para a planilha");
  }
  async function copiarTexto(t, ok) { try { await navigator.clipboard.writeText(t); toast(ok); return true; } catch (e) { return false; } }

  // máscara e cidade do CEP (ViaCEP) enquanto digita
  document.addEventListener("input", async e => {
    if (!e.target.matches("[data-cep]")) return;
    const el = e.target, pos = el.value.length; el.value = fmtCep(el.value);
    if (el.name !== "cep_paciente") return;
    const onde = $("#cepOnde"), c = so(el.value); if (!onde) return;
    if (c.length !== 8) { onde.textContent = ""; return; }
    onde.textContent = "buscando…";
    try { const r = await (await fetch(`https://viacep.com.br/ws/${c}/json/`)).json(); if (so(el.value) !== c) return;
      onde.innerHTML = r.erro ? `<span class="sem-tel">CEP não encontrado, confira</span>` : `${ic("check", "xs")}${esc([r.bairro, r.localidade + "/" + r.uf].filter(Boolean).join(", "))}`; }
    catch (er) { onde.textContent = ""; }
  });
  async function calcularFrete(f) {
    if (CFG.freteModo !== "api") {
      const cep = so(new FormData(f).get("cep_paciente"));
      if (cep.length !== 8) { toast("O CEP precisa ter 8 números"); return; }
      window.open(CFG.freteUrl, "_blank", "noopener"); // abre no mesmo toque (o navegador não bloqueia)
      if (!(await copiarTexto(fmtCep(cep), "CEP " + fmtCep(cep) + " copiado ✓ · cole na SuperFrete"))) toast("Abra a SuperFrete e digite o CEP " + fmtCep(cep));
      const i = f.querySelector("[data-fv]"); if (i) setTimeout(() => i.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
      return;
    }
    const fd = new FormData(f), v = Object.fromEntries(fd.entries()), res = $("#freteRes"), b = f.querySelector("[type=submit]");
    if (!DB.frete) { res.innerHTML = `<div class="info">${ic("box", "sm")}<span>O cálculo de frete funciona no site do consultório (conectado ao Supabase).</span></div>`; return; }
    if (so(v.cep_paciente).length !== 8) { toast("O CEP precisa ter 8 números"); return; }
    if (v.cep_dest !== undefined) { gravarLS("livia_frete_destino", so(v.cep_dest)); gravarLS("livia_frete_pacote", { peso: +v.peso, altura: +v.altura, largura: +v.largura, comprimento: +v.comprimento }); }
    const pk = lerLS("livia_frete_pacote", CFG.fretePacote);
    b.disabled = true; b.innerHTML = `${ic("box", "sm")}Calculando…`;
    res.innerHTML = `<div class="frete-load"><i></i><i></i><i></i></div>`;
    try {
      const ops = (await DB.frete({ cep_origem: so(v.cep_paciente), cep_destino: lerLS("livia_frete_destino", CFG.freteCepDestino || ""), ...pk }))
        .filter(o => o.preco != null && !o.erro).sort((a, b2) => a.preco - b2.preco);
      if (!ops.length) { res.innerHTML = `<div class="info">${ic("x", "sm")}<span>Nenhuma opção de envio para esse CEP.</span></div>`; return; }
      const rapido = ops.reduce((m, o) => (o.prazo != null && (m == null || o.prazo < m.prazo) ? o : m), null);
      const p = v.paciente_id ? pac(v.paciente_id) : null;
      const linhas = ops.map(o => `• ${o.nome}: ${reais(o.preco)}${o.prazo ? ` (até ${o.prazo} ${plural(o.prazo, "dia útil", "dias úteis")})` : ""}`).join("\n");
      const texto = `Olá${p ? ", " + primeiroNome(p.nome) : ""}! Para enviar o kit do seu CEP até a Caixa Postal da Dra. Lívia pelos Correios, o frete fica:\n${linhas}\nQual opção você prefere?`;
      S.freteTexto = texto;
      res.innerHTML = `<div class="frete-ops">${ops.map((o, i) => `<div class="fo ${i === 0 ? "barato" : ""}"><div><b>${esc(o.nome)}</b><span>${esc(o.empresa || "")}${o.prazo ? ` · até ${o.prazo} ${plural(o.prazo, "dia útil", "dias úteis")}` : ""}</span></div>
        <div class="fo-p"><b>${reais(o.preco)}</b>${i === 0 ? `<em>mais barato</em>` : o === rapido ? `<em class="rap">mais rápido</em>` : ""}</div></div>`).join("")}</div>
        <div class="frete-msg"><pre>${esc(texto)}</pre><div class="frete-bts"><button type="button" class="btn" data-action="copiarFrete">${ic("check", "sm")}Copiar mensagem</button>
        ${p && temTel(p) ? `<a class="btn wa" href="${waTexto(p.telefone, texto)}" target="_blank" rel="noopener">${ic("wa", "sm")}Enviar no WhatsApp</a>` : ""}</div></div>`;
      const mais = $("#freteMais"); if (mais) mais.hidden = true;
      setTimeout(() => res.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e) { res.innerHTML = `<div class="info erro-f">${ic("x", "sm")}<span>${esc(e.message)}</span></div>`; }
    finally { b.disabled = false; b.innerHTML = `${ic("box", "sm")}Calcular de novo`; }
  }

  /* ---------- "Esqueci a senha" com o app autenticador ---------- */
  // primeiro acesso: se o autenticador ainda não foi cadastrado, o app pede (dá para deixar para depois; pede de novo no próximo login)
  async function pedirAutenticador() {
    if (MODO !== "supabase" || !DB.senhaFn || S.espiar) return;
    let ativo = true; try { ativo = (await DB.senhaFn({ acao: "status" })).ativo; } catch (e) { return; }
    if (ativo || $("#modalCard")) return;
    abrirModal(`<div class="sh-b"><div class="info">${ic("lock", "sm")}<span><b>Falta só um passo de segurança.</b> Cadastre o app no <b>autenticador do celular</b> (Google ou Microsoft Authenticator). Leva 1 minuto e serve para você trocar a senha sozinha se um dia esquecer, sem depender de ninguém.</span></div>
      <button class="btn pri big" data-action="recConfigurar" style="width:100%;margin-top:12px">${ic("lock", "sm")}Cadastrar agora</button>
      <button class="btn" data-action="fechar" style="width:100%;margin-top:8px">Agora não · lembrar no próximo acesso</button></div>`, "sheet", "Proteja seu acesso");
  }
  async function modalRecuperacao() {
    abrirModal(`<div class="sh-b"><div class="frete-load"><i></i><i></i><i></i></div></div>`, "sheet", "Esqueci a senha");
    let ativo = false; try { ativo = (await DB.senhaFn({ acao: "status" })).ativo; } catch (e) { $("#modalCard .sh-b").innerHTML = `<div class="info erro-f">${ic("x", "sm")}<span>${esc(e.message)}</span></div>`; return; }
    $("#modalCard .sh-b").innerHTML = ativo
      ? `<div class="rec-ok">${ic("check", "lg")}<b>Ativado para ${esc(S.eu || "")}</b><span>Se esquecer a senha, toque em <b>Esqueci a senha</b> na tela de entrada e use o código do autenticador.</span></div>
         <button class="btn" data-action="recConfigurar" style="width:100%;margin-top:12px">${ic("reabrir", "sm")}Trocar de celular / configurar de novo</button>`
      : `<div class="info">${ic("lock", "sm")}<span>Liga o <b>Esqueci a senha</b> da tela de entrada para o perfil <b>${esc(S.eu || "")}</b>. Você cadastra o app no autenticador do celular (o mesmo que usou no GitHub) e, se um dia esquecer a senha, troca com o código de 6 números.</span></div>
         <button class="btn pri big" data-action="recConfigurar" style="width:100%;margin-top:12px">${ic("lock", "sm")}Começar</button>`;
  }
  async function configurarRecuperacao() {
    const corpo = $("#modalCard .sh-b"); if (!corpo) return;
    corpo.innerHTML = `<div class="frete-load"><i></i><i></i><i></i></div>`;
    try {
      const { segredo, uri } = await DB.senhaFn({ acao: "configurar" });
      if (!window.qrcode) await carregarScript("vendor/qrcode-generator-1.4.4.js").catch(() => { });
      let qr = ""; try { const q = qrcode(0, "M"); q.addData(uri); q.make(); qr = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); } catch (e) { }
      const chave = segredo.replace(/(.{4})/g, "$1 ").trim();
      corpo.innerHTML = `<form class="form" data-form="recConfirmar">
        <div class="fp"><b>1</b><span>No celular, abra o <b>Google Authenticator</b> (ou Microsoft Authenticator) e toque em <b>＋</b>.</span></div>
        ${qr ? `<div class="rec-qr">${qr}</div><p class="dica-f" style="text-align:center">Toque em <b>Ler QR Code</b> e aponte para este quadrado.</p>` : ""}
        <div class="fp"><b>2</b><span>Está usando o app <b>no próprio celular</b>? Toque em <a class="lnk" href="${esc(uri)}">abrir no autenticador</a>, ou escolha <b>Inserir chave</b> no autenticador e cole esta chave:</span></div>
        <button type="button" class="rec-chave" data-action="copiarChave" data-k="${segredo}"><code>${chave}</code><span>${ic("check", "xs")}copiar</span></button>
        <div class="fp"><b>3</b><span>Digite o código de 6 números que apareceu para <b>Consultório Dra. Lívia</b>:</span></div>
        <input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" required class="rec-cod"/>
        <button class="btn pri big" type="submit">${ic("check", "sm")}Confirmar</button>
        <p class="dica-f">Não tire foto nem mande esta tela para ninguém: quem tiver a chave consegue gerar os códigos.</p></form>`;
    } catch (e) { corpo.innerHTML = `<div class="info erro-f">${ic("x", "sm")}<span>${esc(e.message)}</span></div>`; }
  }
  function modalEsqueci() {
    if (!DB.senhaFn) return;
    const sel = ($("#loginForm [name=perfil]:checked") || {}).value || "";
    abrirModal(form("esqueci", `<div class="info">${ic("lock", "sm")}<span>Use o código de 6 números do <b>app autenticador</b> (Consultório Dra. Lívia) para criar uma senha nova.</span></div>
      <div class="campo"><span class="rot">Perfil</span><div class="pills">${[["livia", "Dra. Lívia"], ["equipe", "Equipe"], ["contador", "Contador"]].map(([v, l]) => `<label class="pill"><input type="radio" name="perfil" value="${v}" ${sel === v ? "checked" : ""}/><span>${l}</span></label>`).join("")}</div></div>
      <label>Código do autenticador<input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" required class="rec-cod"/></label>
      <label>Senha nova<input type="password" name="nova" autocomplete="new-password" minlength="10" required/></label>
      <label>Repita a senha nova<input type="password" name="nova2" autocomplete="new-password" minlength="10" required/></label>
      <p class="dica-f">10 caracteres ou mais, com letras e números. Se o "Esqueci a senha" ainda não foi ativado para esse perfil, peça para quem está logada ativar em Mais.</p>`, "Trocar senha"), "sheet", "Esqueci a senha");
  }

  /* ---------- Mensagem de agendamento (WhatsApp) ---------- */
  const propostaTxt = t => { if (!t.proposta_data) return "dia a combinar"; const d = new Date(t.proposta_data + "T12:00");
    return `${DIAS[d.getDay()].slice(0, 3)} ${ddmm(d)}${t.proposta_hora ? " · " + t.proposta_hora : ""}${t.proposta_local ? " · " + t.proposta_local : ""}`; };
  const localDoDia = d => (CFG.agendaSemana[d.getDay()] || "Online").replace(/\s*\(.*\)/, "");
  function msgAgendamento(data, hora, local, nome) {
    const h = new Date().getHours(), saud = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
    const on = /online/i.test(local), hr = hora ? hora.replace(/^0?(\d+):(\d\d)$/, (_, a, b) => a + "h" + (b === "00" ? "" : b)) : "";
    return `Olá${nome ? ", " + nome : ""}! ${saud} 💜\n\nA *Dra. Lívia* abriu um horário para o seu *acompanhamento* e me pediu para te agendar. 😊\n\n🗓️ *${data}*\n⏰ *${hr}* (horário de Brasília)\n${on ? "💻 *On-line* · chamada de vídeo no WhatsApp" : "📍 *Consultório " + local + "*"}\n\nConsegue nesse horário? É só me confirmar por aqui. ✨`;
  }
  const horaMsgAg = fd => fd.get("hh") ? `${fd.get("hh")}:${fd.get("mm") || "00"}` : "";
  const localMsgAg = fd => fd.get("modo") === "presencial" ? (fd.get("local") || "") : "Online";
  // 2ª mensagem (depois que a paciente confirma): convite com o link da agenda, igual ao da Central
  const AG_UNID = { Barra: "Barra da Tijuca" };
  function textoMsgAg2(f) {
    const fd = new FormData(f), d = fd.get("dia"), hh = fd.get("hh"), mm = fd.get("mm") || "00", t = S.tarefas.find(x => x.id === fd.get("id")); if (!d || !hh || !t) return "";
    const dt = new Date(d + "T12:00"), on = fd.get("modo") !== "presencial", uni = on ? "" : (fd.get("local") || "").replace(/\s*\(.*\)/, "");
    const dn = DIAS[dt.getDay()], quando = `${dn[0].toUpperCase() + dn.slice(1)} - ${ddmm(dt)} às ${+hh}h${mm === "00" ? "" : mm}`;
    let link = "https://of-s.github.io/DraLivia-Agenda/agenda.html?t=" + (on ? "on" : "pres") + "&d=" + d.replace(/-/g, "") + "T" + hh + mm;
    if (uni) link += "&u=" + encodeURIComponent(AG_UNID[uni] || uni);
    link += "&p=" + encodeURIComponent(primeiroNome(pac(t.paciente_id).nome)) + (on ? "&a=1" : ""); // a=1: orientações de acompanhamento (só on-line)
    return on ? `✅ *Acompanhamento agendado!* 🎉\n\nO acompanhamento será por *chamada de vídeo no WhatsApp*: a Dra. te chamará no horário.\n\n📅 *Data e horário:* ${quando} (horário de Brasília)\n\n📲 *Adicione na sua agenda:*\n${link}\n\n🚨 *Tolerância de atraso: 5 minutos.*`
      : `✅ *Acompanhamento agendado!* 🎉\n\n📍 *Consultório:* ${AG_UNID[uni] || uni}\n📅 *Data e horário:* ${quando} (horário de Brasília)\n\n📲 *Adicione na sua agenda:*\n${link}\n\n🚨 *Tolerância de atraso: 5 minutos.*`;
  }
  const textoMsgAg = f => { const fd = new FormData(f), d = fd.get("dia"), t = S.tarefas.find(x => x.id === fd.get("id")); const dt = d && new Date(d + "T12:00"), dn = dt ? DIAS[dt.getDay()] : ""; return msgAgendamento(dt ? `${dn[0].toUpperCase() + dn.slice(1)}${/feira|sábado|domingo/i.test(dn) ? "" : "-feira"}, ${ddmm(dt)}` : "", horaMsgAg(fd), localMsgAg(fd), t ? primeiroNome(pac(t.paciente_id).nome) : ""); };
  function modalMsgAgendar(id, liberar) {
    const t = S.tarefas.find(x => x.id === id); if (!t) return; const p = pac(t.paciente_id);
    const dias = []; let x = util(new Date()) ? new Date() : proxUtil(new Date());
    while (dias.length < 10) { dias.push(x); x = proxUtil(x); }
    const dSel = t.proposta_data || ymd(dias[0]), hSel = t.proposta_hora || "09:00", modoSel = t.proposta_local && !/online/i.test(t.proposta_local) ? "presencial" : "online", lSel = modoSel === "presencial" ? t.proposta_local : localDoDia(new Date(dSel + "T12:00"));
    const locais = [...new Set([...Object.values(CFG.agendaSemana).map(v => v.replace(/\s*\(.*\)/, "")), "Online"])];
    const [hh0, mm0] = hSel.split(":"), hhSel = hh0.padStart(2, "0"), mmSel = String(Math.min(50, Math.round(+mm0 / 10) * 10)).padStart(2, "0");
    const HH = ["07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19"], MM = ["00", "10", "20", "30", "40", "50"];
    abrirModal(`<form class="sh-form" data-form="${liberar ? "liberar" : "msgAg"}"><input type="hidden" name="id" value="${t.id}"/><div class="sh-b"><div class="form">
      <div class="ma-pac">${av(p.nome, "s")}<b>${esc(p.nome)}</b></div>
      <div class="campo"><span class="rot">Dia</span><div class="ma-dias">${dias.map(d => `<label class="ma-ch"><input type="radio" name="dia" value="${ymd(d)}" ${ymd(d) === dSel ? "checked" : ""}/><span><b>${DIAS[d.getDay()].slice(0, 3)} ${ddmm(d)}</b><small>${/online/i.test(localDoDia(d)) ? "Online" : esc(localDoDia(d)) + " ou online"}</small></span></label>`).join("")}</div></div>
      <div class="campo"><span class="rot">Hora</span><div class="ma-hh">${HH.map(h => `<label class="ma-ch"><input type="radio" name="hh" value="${h}" ${h === hhSel ? "checked" : ""}/><span><b>${h}h</b></span></label>`).join("")}</div></div>
      <div class="campo"><span class="rot">Minutos</span><div class="ma-mm">${MM.map(m => `<label class="ma-ch"><input type="radio" name="mm" value="${m}" ${m === mmSel ? "checked" : ""}/><span><b>:${m}</b></span></label>`).join("")}</div></div>
      <div class="campo"><span class="rot">Como</span><div class="ma-modo">
        <label class="ma-ch"><input type="radio" name="modo" value="online" ${modoSel === "online" ? "checked" : ""}/><span><b>💻 Online</b></span></label>
        <label class="ma-ch"><input type="radio" name="modo" value="presencial" ${modoSel === "presencial" ? "checked" : ""}/><span><b>📍 Presencial</b></span></label></div></div>
      <label class="ma-unid" ${modoSel === "presencial" ? "" : "hidden"}>Unidade<select name="local">${locais.filter(l => !/online/i.test(l)).map(l => `<option ${l === lSel ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      ${liberar ? `<p class="dica-f">A equipe recebe a data e manda a mensagem de agendamento para a paciente.</p>` : `<div class="ma-prev ma-copia" data-action="copiarPrev" data-k="1" role="button" title="Toque para copiar"><pre id="maPrev"></pre><span class="ma-dica">toque para copiar</span></div>
      <div class="campo ma-2"><span class="rot">2ª mensagem · quando ela confirmar</span><div class="ma-prev ma-copia" data-action="copiarPrev" data-k="2" role="button" title="Toque para copiar"><pre id="maPrev2"></pre><span class="ma-dica">toque para copiar</span></div>
        <div class="ma-bts2">${temTel(p) ? `<a class="btn wa" id="maEnviar2" target="_blank" rel="noopener">${ic("wa", "sm")}Enviar 2ª mensagem</a>` : ""}<button type="button" class="btn" data-action="copiarMsgAg2">${ic("check", "sm")}Copiar</button></div></div>`}
    </div></div>${liberar ? `<div class="sh-f"><button class="btn pri big" type="submit">${ic("check", "sm")}Enviar data para a equipe</button></div></form>` : ""}${liberar ? "" : `<div class="sh-f ma-bts">${temTel(p) ? `<a class="btn pri big" id="maEnviar" data-marca-msg target="_blank" rel="noopener">${ic("wa", "sm")}Enviar no WhatsApp</a>` : ""}
      <button type="button" class="btn ${temTel(p) ? "" : "pri big"}" data-action="copiarMsgAg">${ic("check", "sm")}Copiar mensagem</button></div>`}${liberar ? "" : "</form>"}`, "sheet", liberar ? "Informar data da consulta" : "Mensagem de agendamento");
    atualizarMsgAg();
  }
  function atualizarMsgAg() {
    const f = $("#modalCard form[data-form=msgAg]"); if (!f || !$("#maPrev")) return;
    const t = S.tarefas.find(x => x.id === f.querySelector("[name=id]").value), txt = textoMsgAg(f);
    $("#maPrev").textContent = txt;
    const a = $("#maEnviar"); if (a && t) a.href = waTexto(pac(t.paciente_id).telefone, txt);
    const t2 = textoMsgAg2(f); if ($("#maPrev2")) $("#maPrev2").textContent = t2 || "Escolha o dia e a hora.";
    const a2 = $("#maEnviar2"); if (a2 && t) a2.href = waTexto(pac(t.paciente_id).telefone, t2);
  }
  document.addEventListener("change", e => {
    const f = e.target.closest && e.target.closest("form[data-form=msgAg], form[data-form=liberar]"); if (!f) return;
    if (e.target.name === "dia") { const l = f.querySelector("[name=local]"), u = localDoDia(new Date(e.target.value + "T12:00")); if (l && !/online/i.test(u)) l.value = u; }
    if (e.target.name === "modo") { const u = f.querySelector(".ma-unid"); if (u) u.hidden = e.target.value !== "presencial"; }
    if (e.target.matches("[data-hora-livre]") && e.target.value) { f.querySelectorAll("[name=hora]").forEach(r => r.checked = false);
      let o = f.querySelector("[name=hora][data-livre]"); if (!o) { o = document.createElement("input"); o.type = "radio"; o.name = "hora"; o.hidden = true; o.dataset.livre = "1"; f.appendChild(o); } o.value = e.target.value; o.checked = true; }
    atualizarMsgAg();
  });
  async function marcarMsgEnviada(f) {
    const fd = new FormData(f), id = fd.get("id"), t = S.tarefas.find(x => x.id === id); if (!t) return;
    const patch = { msg_enviada_em: nowISO(), proposta_data: fd.get("dia") || null, proposta_hora: horaMsgAg(fd) || null, proposta_local: localMsgAg(fd) || null };
    try { await DB.alterar("tarefas", id, patch); fecharModal(); await carregar(); render(true); toast(`Mensagem enviada ✓ · quando ${primeiroNome(pac(t.paciente_id).nome)} confirmar, toque em Agendada`); }
    catch (e) { toast("⚠️ " + e.message); }
  }
  // "Enviar no WhatsApp": abre o WhatsApp (o link segue normal) e marca como enviada
  document.addEventListener("click", e => { const a = e.target.closest && e.target.closest("a[data-marca-msg]"); if (a) { atualizarMsgAg(); setTimeout(() => marcarMsgEnviada(a.closest("form")), 50); } }, true);

  // Mensagem para a paciente: a dúvida foi registrada e a Dra. responde depois
  function avisarDuvidaRecebida(pid) {
    const p = pac(pid); if (!p || !p.nome) return;
    const txt = msg("duvida_recebida", p); S.freteTexto = txt;
    abrirModal(`<div class="sh-b"><div class="ma-pac">${av(p.nome, "s")}<b>${esc(p.nome)}</b></div>
      <p class="dica-f" style="margin:10px 2px">Avise a paciente que a dúvida foi registrada:</p>
      <div class="ma-prev"><pre>${esc(txt)}</pre></div></div>
      <div class="sh-f ma-bts">${temTel(p) ? `<a class="btn pri big" href="${waTexto(p.telefone, txt)}" target="_blank" rel="noopener" data-fecha-depois>${ic("wa", "sm")}Enviar no WhatsApp</a>` : ""}
      <button type="button" class="btn ${temTel(p) ? "" : "pri big"}" data-action="copiarFrete">${ic("check", "sm")}Copiar mensagem</button>
      <button type="button" class="btn ghost" data-action="fechar">Agora não</button></div>`, "sheet", "Dúvida cadastrada ✓");
  }
  document.addEventListener("click", e => { if (e.target.closest && e.target.closest("a[data-fecha-depois]")) setTimeout(fecharModal, 300); }, true);


  /* ---------- Comentários de cada paciente/pendência ---------- */
  const notas = t => Array.isArray(t.comentarios) ? t.comentarios : [];
  const quemNota = n => n.por ? (/l[ií]via/i.test(n.por) ? "Dra." : primeiroNome(n.por)) : "";
  const ultimaNota = (t, cls = "nota") => { const n = notas(t)[notas(t).length - 1];
    return `<button class="${cls}" data-action="comentar" data-id="${t.id}">💬 ${esc(n.texto)}<small>${[quemNota(n), quandoCurto(n.em)].filter(Boolean).join(" · ")}</small></button>`; };
  function modalComentarios(id) {
    const t = S.tarefas.find(x => x.id === id); if (!t) return; const p = pac(t.paciente_id), arr = notas(t);
    abrirModal(`<form class="sh-form" data-form="comentario"><input type="hidden" name="id" value="${t.id}"/><div class="sh-b"><div class="form">
      <div class="ma-pac">${av(p.nome, "s")}<b>${esc(p.nome)}</b></div>
      ${arr.length ? `<div class="notas">${arr.map((n, i) => `<div class="nota-it" data-nota="${i}"><p>${esc(n.texto)}</p><small>${[quemNota(n), fmtDH(n.em)].filter(Boolean).join(" · ")}${n.editado_em ? " · editado" : ""}</small>
        <div class="nota-bts"><button type="button" class="lnk" data-action="notaEditar" data-id="${t.id}" data-i="${i}">${ic("edit", "xs")}editar</button><button type="button" class="lnk perigo" data-action="notaApagar" data-id="${t.id}" data-i="${i}">${ic("trash", "xs")}apagar</button></div></div>`).join("")}</div>` : `<p class="dica-f">Nenhum comentário ainda.</p>`}
      <label>Novo comentário<textarea name="texto" rows="3" maxlength="500" required placeholder="Ex.: disse que paga sexta · pediu para chamar à tarde"></textarea></label>
    </div></div><div class="sh-f"><button class="btn pri big" type="submit">${ic("check", "sm")}Salvar comentário</button></div></form>`, "sheet", "Comentários");
  }

  function modalTrocaObrigatoria() {
    abrirModal(form("senha", `<div class="info">${ic("lock", "sm")}<span><b>Por segurança, crie uma senha nova.</b> Use 10 caracteres ou mais, com letras e números. Ex.: uma frase como <i>Lamina-Botafogo-2026!</i></span></div>
      <input type="text" name="username" autocomplete="username" value="${esc(S.eu || "")}" hidden/>
      <label>Senha nova<input type="password" name="nova" autocomplete="new-password" minlength="10" required/></label>
      <label>Repita a senha nova<input type="password" name="nova2" autocomplete="new-password" minlength="10" required/></label>
      <p class="dica-f">No iPhone, aceite "Salvar senha" quando aparecer: da próxima vez você entra com o Face ID.</p>`, "Salvar senha nova"), "sheet", "Trocar a senha");
    const x = $("#modalCard .sh-h [data-action=fechar]"); if (x) x.remove(); const ov = $("#camada .overlay"); if (ov) ov.removeAttribute("data-action");
  }

  /* ---------- Toast com desfazer ---------- */
  let toastT;
  function toast(texto, desfazer) {
    const el = $("#toast"); el.innerHTML = ""; const s = document.createElement("span"); s.textContent = texto; el.appendChild(s);
    el.classList.toggle("temacao", !!desfazer);
    if (desfazer) { const b = document.createElement("button"); b.textContent = "Desfazer"; b.onclick = () => { el.classList.remove("show"); desfazer(); }; el.appendChild(b); }
    el.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 2000);
  }
  function concluir(id, btn) {
    const t = S.tarefas.find(x => x.id === id); if (!t) return;
    const nome = primeiroNome(pac(t.paciente_id).nome);
    marcar(id, btn, { status: "concluida", concluida_em: nowISO() },
      { feedback: `Retorno de ${nome} feito ✓`, duvida: `Dúvida de ${nome} respondida ✓`, acompanhamento: `Consulta de ${nome} realizada ✓` }[t.tipo]);
  }
  // Muda a tarefa com animação (✓, confete, linha saindo) e oferece "Desfazer"
  function marcar(id, btn, patch, texto) {
    const t = S.tarefas.find(x => x.id === id); if (!t) return;
    const antes = Object.fromEntries(Object.keys(patch).map(k => [k, t[k] ?? null]));
    const row = btn && btn.closest(".row, .foco");
    const go = async () => {
      try { await DB.alterar("tarefas", id, patch); await carregar(); render(true); if (modalAberto() && $("#modalCard").dataset.ficha) modalFicha($("#modalCard").dataset.ficha); }
      catch (e) { toast("⚠️ " + e.message); return; }
      toast(texto, () => acao(() => DB.alterar("tarefas", id, antes), "Desfeito"));
    };
    try { navigator.vibrate && navigator.vibrate(18); } catch (e) { }
    if (btn && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      btn.classList.add("ok-anim"); btn.innerHTML = `<svg class="ic chk" viewBox="0 0 24 24"><path d="m5 12.5 4.4 4.4L19 7.4"/></svg>Feito`;
      confete(btn);
    }
    if (row && !matchMedia("(prefers-reduced-motion: reduce)").matches) { row.style.maxHeight = row.offsetHeight + "px"; setTimeout(() => row.classList.add("saindo"), 250); setTimeout(go, 950); } else go();
  }

  // Confete discreto saindo do botão
  function confete(el) {
    const r = el.getBoundingClientRect(), cores = ["#7448A6", "#2F5FA8", "#1E7F78", "#B2466B", "#E0A23A", "#5E2F5A"];
    for (let i = 0; i < 16; i++) {
      const c = document.createElement("i"); c.className = "confete";
      const ang = (Math.PI * 2 * i) / 16 + Math.random() * .4, dist = 40 + Math.random() * 50;
      c.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;background:${cores[i % cores.length]};--dx:${Math.cos(ang) * dist}px;--dy:${Math.sin(ang) * dist - 20}px;--rot:${Math.random() * 360}deg`;
      document.body.appendChild(c); setTimeout(() => c.remove(), 900);
    }
  }
  // Efeito de onda ao tocar nos botões
  document.addEventListener("pointerdown", e => {
    const b = e.target.closest(".btn, .acao, .sq, .cf, .novo-i, .add-i, .side-new, .hc, .row.clk");
    if (!b || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2, o = document.createElement("span");
    o.className = "onda"; o.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    b.appendChild(o); setTimeout(() => o.remove(), 650);
  });

  /* ================= eventos ================= */
  document.addEventListener("click", async e => {
    const opt = e.target.closest(".picker .opt[data-id]");
    if (opt) return escolherPac(opt.closest(".picker"), opt.dataset.id);
    if (e.target.closest("a[href]")) return; // WhatsApp e outros links abrem sozinhos, sem abrir a ficha
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const { action: a, id, tipo, pid, tab } = el.dataset;
    if (el.tagName === "A") return;
    if (S.espiar && !["nav", "tile", "cat", "toggleSec", "filtro", "ficha", "palette", "fechar", "avisos", "mais", "sairEspiar", "tema", "pular", "focoNav", "copiarLinkAtend", "fecharInline", "backup", "apToggle", "comentar", "verNota", "copiarNF", "baixarNF", "frete", "freteMais", "copiarFrete", "copiarCep", "relMes", "relImprimir", "relVer"].includes(a)) { toast("👀 Só visualização. Toque em \"Voltar ao meu\" para mexer."); return; }
    const t = id && S.tarefas.find(x => x.id === id);
    const fichaId = modalAberto() && $("#modalCard").dataset.ficha;
    switch (a) {
      case "nav": ir(el.dataset.tab); break;
      case "baterPonto": el.disabled = true; await baterPonto(); break;
      case "pontoDia": modalPontoDia(el.dataset.dia); break;
      case "pontoMes": { const [y, m] = mesRef().split("-").map(Number), d = new Date(y, m - 1 + (+el.dataset.d), 15); S.pontoMes = ymd(d).slice(0, 7); render(true); break; }
      case "pontoJornada": modalJornada(); break;
      case "pontoPDF": baixarPontoPDF(); break;
      case "pontoXLSX": baixarPontoXLSX(); break;
      case "cat": S.f.inbox = S.f.inbox === el.dataset.v ? "tudo" : el.dataset.v; render(true); break;
      case "pular": pularFoco(); break;
      case "rotina": marcarRotina(el); break;
      case "pedirNota": modalPedirNota(el.dataset.pid || ""); break;
      case "editarNota": modalPedirNota("", id); break;
      case "verNota": modalNota(id); break;
      case "verNotaLista": modalNota(id, el.dataset.v); break;
      case "nfMesma": { const n = S.notas.find(x => x.id === id); if (!n) break; // lista com TODAS as pendentes da pessoa, de qualquer aba
        const arr = mesmasNF(n).sort((a, b) => refNF(a).localeCompare(refNF(b)));
        const onde = x => faltaNF(x).length ? `Falta: ${faltaNF(x).slice(0, 3).join(", ")}${faltaNF(x).length > 3 ? "…" : ""}` : "Com o contador";
        abrirModal(`<div class="sh-b"><p class="expl" style="margin-top:0"><b>${esc(n.nome)}</b> tem ${arr.length} notas pendentes. Toque em uma para abrir.</p>
          <div class="nf-pl">${arr.map(x => `<button class="nf-pl-i" data-action="verNotaLista" data-id="${x.id}" data-v="${n.id}"><span class="nf-pl-t"><b>${dataBR(x.data_consulta) || "sem data"}</b><b>${reaisNF(totalNF(x))}</b></span><span class="nf-pl-p">${esc(rotuloNF(x.procedimento || ""))}${antigaNF(x) ? " · anterior a outubro" : ""}</span><span class="tag ${faltaNF(x).length ? "late" : "ok"}">${esc(onde(x))}</span></button>`).join("")}</div></div>`, "sheet", "Notas pendentes da paciente"); break; }
      case "cobradoNF": { const n = S.notas.find(x => x.id === id); if (!n) break; const on = !cobradoPessoaNF(n), grp = mesmasNF(n); // marca todas as notas pendentes da pessoa
        acao(() => Promise.all(grp.map(x => DB.alterar("notas", x.id, { cobrado_em: on ? nowISO() : null, cobrado_por: on ? S.eu || null : null }))), on ? (grp.length > 1 ? `Marcado como cobrado · ${grp.length} notas ✓` : "Marcado como cobrado ✓") : "Desmarcado"); break; }
      case "cobrarNF": { const n = S.notas.find(x => x.id === id); if (!n) break; const h = waTexto(telNF(n), msgCobrarNF(n)); if (!h) { modalTelNF(n); break; }
        abrirWA(h); break; }
      case "copiarMsgNF": { const n = S.notas.find(x => x.id === id); if (n) copiarTexto(msgCobrarNF(n), "Mensagem copiada ✓ · cole no WhatsApp da paciente"); break; }
      case "waSoltoNF": { const n = S.notas.find(x => x.id === id), l = n && waLink(telNF(n)); if (l) abrirWA(l); break; }
      case "planilhaNF": { if (!DB.planilha) { toast("A planilha só funciona no app on-line."); break; } el.disabled = true; toast("Lendo a planilha…");
        DB.planilha({ acao: "ver" }).then(r => { if (r.baixas.length + r.emitidas.length + r.pedidos.length || abasPuladas(r).length) modalPlanilha(r); else toast("Sem importação · tá tudo atualizado ✓"); }).catch(e => toast("⚠️ " + e.message)).finally(() => { el.disabled = false; }); break; }
      case "planilhaAplicar": { el.disabled = true; el.textContent = "Atualizando…";
        const esc2 = [...document.querySelectorAll(".pl-ck:checked")].map(c => c.value);
        if (!esc2.length) { toast("Nada marcado."); el.disabled = false; el.textContent = "Atualizar os marcados"; break; }
        let feitas = null;
        acao(async () => { const r = await DB.planilha({ acao: "aplicar", escolhidos: esc2 }); feitas = Number(r && r.gravados) || 0; fecharModal(); })
          .then(() => { if (feitas == null) { el.disabled = false; el.textContent = "Atualizar os marcados"; return; } toast(feitas ? `${feitas} ${feitas === 1 ? "importada" : "importadas"} da planilha ✓` : "Sem importação · tá tudo atualizado ✓"); }); break; }
      case "copiarNF": copiarTexto(el.dataset.v, "Copiado ✓"); break;
      case "copiarNotasEmit": { const n = S.notas.find(x => x.id === id); if (n) copiarTexto(msgNotasEmit(emitidasDaPessoa(n)), "Mensagem copiada ✓ · cole no WhatsApp da paciente"); break; }
      case "copiarIdsEmit": { const ids = (el.dataset.ids || "").split(","), sel = S.notas.filter(n => ids.includes(n.id)).sort((a, b) => refNF(a).localeCompare(refNF(b))), arr = sel.filter(n => n.status === "emitida");
        if (sel.length) copiarTexto(msgNotasEmit(arr, sel.filter(n => n.status === "pendente")), "Mensagem copiada ✓ · cole no WhatsApp da paciente"); break; }
      case "valorConferidoNF": { const n = S.notas.find(x => x.id === id); if (!n) break;
        DB.alterar("notas", id, { valor_conferido: true }).then(() => { n.valor_conferido = true; render(true); toast("✓ Valor conferido"); }).catch(er => toast("⚠️ " + er.message)); break; }
      case "nfValor": { const i = el.closest("form") && el.closest("form").querySelector("[name=valor]"); if (i) { i.value = el.dataset.v; el.parentNode.querySelectorAll(".nf-val").forEach(x => x.classList.toggle("on", x === el)); } break; }
      case "nfNomeCompleto": { const i = el.closest("form") && el.closest("form").querySelector("[name=nome_nota]"); if (i) { i.value = el.dataset.v; el.remove(); toast("✓ Nome completo colocado · confira e salve"); } break; }
      case "nfPuxarPac": { const p = pac(id), f = el.closest("form"); if (p && f) puxarPacNF(f, p); break; }
      case "baixarNF": fecharModal(); baixarNF(); break;
      case "baixarNFpdf": fecharModal(); baixarNFpdf(); break;
      case "baixarNFmenu": abrirModal(`<div class="sh-b"><p class="expl" style="margin-top:0">Escolha o formato. Vão só as notas <b>pendentes, prontas para emitir</b>: ${nfPendRec().length}${nfPendAnt().length ? ` + ${nfPendAnt().length} anteriores a outubro, em separado` : ""}.${!ehContador() && nfFaltam().length ? ` ${nfFaltam().length === 1 ? "A 1 que ainda falta dados não vai." : `As ${nfFaltam().length} que ainda faltam dados não vão.`}` : ""}</p>
        <div class="baixar-op"><button class="btn big" data-action="baixarNFpdf">${ic("nf")}<span><b>PDF</b><small>para ver, imprimir ou mandar</small></span></button>
        <button class="btn big" data-action="baixarNF">${ic("baixar")}<span><b>Excel</b><small>planilha .xlsx, dá para editar</small></span></button></div></div>`, "sheet", "Baixar notas fiscais"); break;
      case "excluirNota": if (confirm("Excluir este pedido de nota fiscal?")) { fecharModal(); acao(() => DB.excluir("notas", id), "Pedido excluído"); } break;
      case "desfazerNF": acao(async () => { await DB.alterar("notas", id, { status: "pendente", numero_nf: null, emitida_em: null, emitida_por: null }); fecharModal(); }, "Voltou para emitir"); break;
      case "comentar": modalComentarios(id); break;
      case "notaApagar": { const i = +el.dataset.i, arr = notas(t); if (!arr[i] || !confirm("Apagar este comentário?\n\n" + arr[i].texto)) break;
        try { await DB.alterar("tarefas", id, { comentarios: arr.filter((_, k) => k !== i) }); await carregar(); render(true); modalComentarios(id); toast("Comentário apagado"); } catch (er) { toast("⚠️ " + er.message); } break; }
      case "notaEditar": { const i = +el.dataset.i, box = el.closest(".nota-it"), n = notas(t)[i]; if (!box || !n) break;
        box.innerHTML = `<textarea class="nota-ed" rows="3" maxlength="500">${esc(n.texto)}</textarea><div class="nota-bts"><button type="button" class="btn sm pri" data-action="notaSalvar" data-id="${id}" data-i="${i}">${ic("check", "xs")}Salvar</button><button type="button" class="btn sm ghost" data-action="comentar" data-id="${id}">Cancelar</button></div>`;
        box.querySelector("textarea").focus(); break; }
      case "notaSalvar": { const i = +el.dataset.i, tx = (el.closest(".nota-it").querySelector("textarea").value || "").trim(); if (!tx) { toast("Escreva o comentário ou toque em apagar"); break; }
        const arr = notas(t).map((n, k) => k === i ? { ...n, texto: tx, editado_em: nowISO() } : n);
        try { await DB.alterar("tarefas", id, { comentarios: arr }); await carregar(); render(true); modalComentarios(id); toast("Comentário atualizado ✓"); } catch (er) { toast("⚠️ " + er.message); } break; }
      case "apToggle": { let m = false; try { m = localStorage.getItem("livia_ap_min") === "1"; localStorage.setItem("livia_ap_min", m ? "0" : "1"); } catch (er) { } render(true); break; }
      case "msgToggle": { const c = campoMsg(t), naFicha = !!el.closest(".jor-msg"); acao(async () => { await DB.alterar("tarefas", id, { [c]: t[c] ? null : nowISO() }); }, t[c] ? "Desmarcado · voltou para a etapa anterior" : "Mensagem enviada ✓ · aguardando retorno").then(() => { if (naFicha) modalFicha(t.paciente_id); }); break; }
      case "avisoRecebida": marcarAvisoRecebida(id); break;
      case "msgAgendar": modalMsgAgendar(id); break;
      case "materiais": abrirMateriais(); break;
      case "matAbrir": { const w = window.open("", "_blank"); DB.materiais.url(el.dataset.n).then(u => { if (w) w.location = u; else location.href = u; }).catch(er => { if (w) w.close(); toast("⚠️ " + er.message); }); break; }
      case "matEnviar": enviarMaterial(el.dataset.n); break;
      case "copiarLinkAtend": copiarTexto(PAGINA_ATEND, "Link da página de atendimento copiado ✓"); break;
      case "avisarRecebidas": abrirModal(`<div class="sh-b"><div class="form">${cartaoRecebidas()}</div></div>`, "sheet", "Avisar lâmina recebida"); break;
      case "copiarPrev": { const f = el.closest("form"), tx = el.dataset.k === "2" ? textoMsgAg2(f) : textoMsgAg(f); if (tx) { copiarTexto(tx, (el.dataset.k === "2" ? "2ª mensagem" : "Mensagem") + " copiada ✓ · cole no WhatsApp"); el.classList.add("copiou"); setTimeout(() => el.classList.remove("copiou"), 900); } break; }
      case "copiarMsgAg2": { const f = el.closest("form"); copiarTexto(textoMsgAg2(f), "2ª mensagem copiada ✓ · cole no WhatsApp"); break; }
      case "copiarMsgAg": { const f = el.closest("form"); copiarTexto(textoMsgAg(f), "Mensagem copiada ✓ · cole no WhatsApp"); marcarMsgEnviada(f); break; }
      case "msgDia": case "msgHora": break;
      case "pendVista": { const v2 = lerVistas(); v2.push(el.dataset.k); try { localStorage.setItem("livia_pend_vistas", JSON.stringify(v2.slice(-300))); } catch (er) { } const sec = el.closest(".ap-it"); if (sec) { sec.classList.add("saindo-ap"); setTimeout(() => render(true), 300); } else render(true); break; }
      case "ativarAvisos": try { Notification.requestPermission().then(r => { toast(r === "granted" ? "Avisos ligados neste aparelho ✓" : "Avisos não liberados no aparelho"); render(true); }); } catch (er) { toast("Este aparelho não aceita avisos do site"); } break;
      case "frete": modalFrete(pid || ""); break;
      case "envio": modalEnvio(pid || ""); break;
      case "abrirCentral": S.centralPid = el.dataset.pid || null; fecharModal(); S.tab = "central"; S.entrar = true; render(true); break;
      case "nomesPlanilha": modalNomesPlanilha(); break;
      case "copiarNomes": { const t = nomesPlanilha().join("\n");
        if (!(await copiarTexto(t, `${nomesPlanilha().length.toLocaleString("pt-BR")} nomes copiados ✓ · cole na célula A1 da aba Pacientes`))) {
          const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([t], { type: "text/plain" })); a.download = "pacientes-nomes.txt"; a.click(); toast("Baixei o arquivo com os nomes · abra e copie tudo"); } break; }
      case "copiarEnvio": copiarTexto((S.envio || {})[el.dataset.k] || "", el.dataset.k === "cor" ? "Copiado ✓ · cole no grupo dos Correios" : "Mensagem copiada ✓ · cole no WhatsApp da paciente"); break;
      case "relMes": S.relMes = el.dataset.v; render(true); break;
      case "relVer": modalRelVer(el.dataset.f); break;
      case "relConfirmar": confirmarRelatorio(); break;
      case "relCancelar": S.relPrev = null; render(true); break;
      case "relImprimir": window.print(); break;
      case "recuperacao": modalRecuperacao(); break;
      case "recConfigurar": configurarRecuperacao(); break;
      case "copiarChave": copiarTexto(el.dataset.k, "Chave copiada ✓ · cole no autenticador"); break;
      case "esqueci": modalEsqueci(); break;
      case "senha": abrirModal(form("senha", `<div class="info">${ic("lock", "sm")}<span>Troca a senha do perfil <b>${esc(S.eu || "")}</b>. Use pelo menos 10 caracteres, misturando letras, números e um símbolo. Ex.: uma frase como <i>Lamina-Botafogo-2026!</i></span></div>
        <label>Senha nova<input type="password" name="nova" autocomplete="new-password" minlength="10" required/></label>
        <label>Repita a senha nova<input type="password" name="nova2" autocomplete="new-password" minlength="10" required/></label>
        <p class="dica-f">Depois de trocar, avise a outra pessoa que usa este perfil. A senha nova não fica salva em lugar nenhum além do login.</p>`, "Trocar senha"), "sheet", "Trocar senha"); break;
      case "copiarCep": copiarTexto(fmtCep(el.dataset.cep), "CEP " + fmtCep(el.dataset.cep) + " copiado ✓"); break;
      case "copiarFrete": try { await navigator.clipboard.writeText(S.freteTexto || ""); toast("Mensagem copiada ✓"); } catch (er) { toast("Não deu para copiar"); } break;
      case "freteMais": { const d = $("#freteMais"); d.hidden = !d.hidden; break; }
      case "trocarTel": { const c = el.closest(".tel-oculto"); c.innerHTML = `<label>Novo celular / WhatsApp<input name="telefone" inputmode="tel" placeholder="(21) 99999-9999" autocomplete="off" required/></label>`; c.querySelector("input").focus(); break; }
      case "backup": exportarTudo(el); break;
      case "focoNav": navFoco(+el.dataset.d); break;
      case "espiar": S.espiar = el.dataset.v === "contador" ? "contador" : ehDraDeVerdade() ? "equipe" : "dra"; S.f.inbox = "tudo"; fecharModal(); if (S.espiar === "contador") { S.f.nf = "emitir"; S.f.nfBusca = ""; } ir(S.espiar === "contador" ? "notas" : "hoje"); toast(`👀 Vendo a tela ${S.espiar === "dra" ? "da Dra." : S.espiar === "contador" ? "do Contador" : "da Equipe"} · só visualizar`); break;
      case "sairEspiar": { const eraCont = S.espiar === "contador"; S.espiar = false; S.f.inbox = "tudo"; fecharModal(); ir(eraCont ? "notas" : "hoje"); break; }
      case "demanda": modalDemanda(id); break;
      case "demPausa": { const d = S.demandas.find(x => x.id === id); if (d) acao(() => DB.alterar("demandas", id, { ativa: !d.ativa }), d.ativa ? "Pedido pausado" : "Pedido ativado"); break; }
      case "demExcluir": { const d = S.demandas.find(x => x.id === id); if (d && confirm("Excluir o pedido \"" + d.texto + "\"?")) { fecharModal(); acao(() => DB.excluir("demandas", id), "Pedido excluído"); } break; }
      case "rotinaExtraX": { const r = S.rotina.find(x => x.id === id); if (r) acao(() => DB.excluir("rotina", id), "Tarefa removida"); break; }
      case "tile": if (el.dataset.k) S.f[el.dataset.k] = el.dataset.v; ir(el.dataset.tab); break;
      case "filtro": S.f[el.dataset.k] = el.dataset.v; S.entrar = true; render(true); break;
      case "visao": S.visao = el.dataset.v; try { localStorage.setItem("livia_visao", S.visao); } catch (er) { } S.f.inbox = "tudo"; S.entrar = true; fecharModal(); render(true); break;
      case "sair": await DB.sair(); location.reload(); break;
      case "fechar": fecharModal(); break;
      case "palette": abrirPaleta(); break;
      case "avisos": abrirAvisos(); break;
      case "mais": abrirMais(); break;
      case "verImps": abrirImportacoes(); break;
      case "tema": S.tema = el.dataset.v; try { localStorage.setItem("livia_tema", S.tema); } catch (er) { } aplicarTema(S.tema); break;
      case "instalar": if (S.instalar) { S.instalar.prompt(); S.instalar = null; fecharModal(); } break;
      case "toggleSec": S.secAberta = S.secAberta || {}; S.secAberta[el.dataset.k] = !S.secAberta[el.dataset.k]; render(true); break;
      case "ficha": modalFicha(id); break;
      case "editarPac": abrirModal(formPaciente(pac(id)), "sheet", "Editar paciente"); break;
      case "editarTarefa": modalEditar(id); break;
      case "voltarLamina": await acao(async () => {
        // desfaz "lâmina chegou": volta para Aguardando lâmina sem apagar a consulta paga
        await DB.alterar("tarefas", id, { lamina_em: null, lamina_info_em: null, lamina_info_por: null, prazo: null, pacote_id: null, status: "aberta", agendada_em: null, data_consulta: null });
        fecharModal();
      }, `↩ ${primeiroNome(pac(t.paciente_id).nome)} voltou para Aguardando lâmina`); break;
      case "novo": modalNovo(tipo, pid || ""); if (pid && $("#modalCard form")) $("#modalCard form").dataset.voltar = pid; break;
      case "inline": if (modalAberto()) fecharModal(); S.aberto = { id, foco: true }; render(true); break;
      case "fecharInline": S.aberto = null; render(true); break;
      case "concluir": concluir(id, el); break;
      // agendar encerra o acompanhamento aqui (o resto é no sistema de agendamento)
      case "agendada": marcar(id, el, { status: "concluida", agendada_em: nowISO(), concluida_em: nowISO() }, `Consulta de ${primeiroNome(pac(t.paciente_id).nome)} agendada ✓`); break;
      case "desagendar": await acao(() => DB.alterar("tarefas", id, { status: "aberta", agendada_em: null, data_consulta: null }), "Voltou para Agendar"); break;
      case "excluirImp": {
        const imp = S.importacoes.find(x => x.id === id), n = S.pacientes.filter(p => p.importacao_id === id).length;
        if (el.dataset.armado !== "1") { el.dataset.armado = "1"; el.textContent = `Confirmar: excluir ${n.toLocaleString("pt-BR")} ${n === 1 ? "paciente" : "pacientes"}?`; el.classList.add("armado"); toast("Toque de novo para confirmar. Retornos e consultas dessas pacientes também saem."); setTimeout(() => { if (el.isConnected) { el.dataset.armado = ""; el.textContent = "Excluir esta importação"; el.classList.remove("armado"); } }, 5000); return; }
        if (imp) { el.disabled = true; await excluirImportacao(id); if (modalAberto()) abrirImportacoes(); }
        break;
      }
      case "reabrir": await acao(async () => {
        const st = t.tipo === "duvida" ? "aguardando_dra" : "aberta";
        if (t.tipo === "acompanhamento") { await DB.alterar("tarefas", id, t.so_lamina ? { so_lamina: false, pagamento: "pendente_lamina", pago_em: null } : { agendada_em: null, data_consulta: null }); }
        await DB.alterar("tarefas", id, { status: st, concluida_em: null }); if (fichaId) modalFicha(fichaId);
      }, "Reaberto"); break;
      case "pago": {
        const nomeP = primeiroNome(pac(t.paciente_id).nome);
        // lâmina paga: vai para a Dra. dar o retorno da análise
        if (t.pagamento === "pendente_lamina" && !t.pago_em) { marcar(id, el, { pagamento: "pago", pago_em: nowISO(), analise_pendente: true, prazo: null }, `Pagamento de ${nomeP} confirmado ✓ · a Dra. foi avisada para dar o retorno da análise`); break; }
        // complemento / nova consulta pagos: a Dra. informa a data e a equipe agenda
        marcar(id, el, { pagamento: "pago", pago_em: t.pago_em || nowISO(), prazo: null }, `Pagamento de ${nomeP} confirmado ✓ · foi para Agendar consulta`); break;
      }
      case "analiseOk": marcar(id, el, { analise_pendente: false, status: "concluida", concluida_em: nowISO(), so_lamina: true }, `Retorno da análise de ${primeiroNome(pac(t.paciente_id).nome)} ✓`); break;
      case "liberar": modalMsgAgendar(id, true); break;
      case "usarLamina": { const k = pacoteLivre(id); if (!k) break; await acao(async () => { await DB.inserir("laminas", [{ paciente_id: id, pacote_id: k.id, enviada_em: toDateInput(new Date()), recebida_em: toDateInput(new Date()), rastreio: null, obs: "uso manual" }]); }, `✓ 1 lâmina usada · restam ${saldoPaciente(id) - 1}`); break; }
      case "passo": { const f = el.closest("form"), i = f.querySelector("[name=n]"), n = Math.max(1, (+i.value || 1) + (+el.dataset.d)); i.value = n;
        f.querySelector("[data-lam]").textContent = `${n * CFG.laminasPorPacote} lâminas`; f.querySelector("[data-pac]").textContent = `${n} ${plural(n, "pacote", "pacotes")}`; break; }
      case "trocarPac": { const pk = el.closest(".picker"), f = pk.closest("form"); pk.outerHTML = picker(""); f.querySelector(".pick-q").focus(); const cx = f.querySelector("[data-ctx=chegou]"); if (cx) cx.innerHTML = ctxChegou(""); break; }
      case "pickRecente": escolherPac(el.closest(".picker"), id); break;
      case "pickEspera": { const f = el.closest("form"); escolherPac(f.querySelector(".picker"), id); break; }
      case "quando": { const i = el.closest("form").querySelector("[name=data_ref]"); i.value = toLocalInput(Date.now() + (+el.dataset.h) * H); i.dispatchEvent(new Event("input", { bubbles: true })); break; }
      case "ajustarData": { const f = el.closest("form"), box = f.querySelector("[data-ajuste]"); box.classList.remove("hidden"); el.classList.add("hidden"); break; }
      case "excluir": {
        const nomes = { pacientes: "a paciente e todo o histórico", pacotes: "o pacote", tarefas: "o registro" };
        if (el.dataset.armado !== "1") { el.dataset.armado = "1"; el.dataset.html = el.innerHTML; el.textContent = "Confirmar?"; el.classList.add("armado"); toast(`Toque de novo para excluir ${nomes[tab]}`); setTimeout(() => { if (el.isConnected) { el.dataset.armado = ""; el.innerHTML = el.dataset.html; el.classList.remove("armado"); } }, 4000); return; }
        await acao(async () => { await DB.excluir(tab, id); if (pid && tab !== "pacientes") modalFicha(pid); else fecharModal(); }, "Excluído"); break;
      }
      case "impCancelar": S.imp = null; render(true); break;
      case "impConfirmar": el.disabled = true; el.textContent = "Importando..."; await confirmarImport(); S.entrar = true; render(true); break;
    }
  });
  function escolherPac(pk, id) {
    const f = pk.closest("form"); usarRecente(id);
    pk.outerHTML = picker(id);
    const cx = f.querySelector("[data-ctx=chegou]"); if (cx) cx.innerHTML = ctxChegou(id);
    if (f.dataset.form === "frete" && CFG.freteModo !== "api") mensagemFrete(f);
    if (f.dataset.form === "envio") pintarEnvio(f);
    if (f.dataset.form === "pedirNota") { const h = f.querySelector("#nfHist"); if (h) h.innerHTML = histNF(id); const u = ultimaNF(id), p = pac(id);
      const set = (n, v) => { const i = f.querySelector(`[name=${n}]`); if (i && v && !i.value) i.value = v; };
      for (const src of [u, p].filter(Boolean)) { set("cpf", fmtCPF(src.cpf || "")); set("nascimento", src.nascimento); set("email", src.email); set("cep", src.cep ? fmtCep(src.cep) : ""); ["rua", "numero", "complemento", "bairro", "cidade", "uf"].forEach(k => set(k, src[k])); }
      set("telefone", fmtTelNF((u && u.telefone) || p.telefone || "")); set("email", p.email); }
  }

  document.addEventListener("input", e => {
    const el = e.target;
    if (el.id === "busca") { S.busca = el.value; S.focoBusca = true; render(true); return; }
    if (el.id === "palQ") { S.palSel = 0; pintarPaleta(el.value); return; }
    if (el.dataset.rascunho) { S.rascunho[el.dataset.rascunho] = el.value; return; }
    if (el.name === "data_ref" && el.closest("form[data-form=feedback]")) { const ms = new Date(el.value).getTime(), tx = el.closest("form").querySelector("[data-prazo-txt]"); if (tx && !isNaN(ms)) tx.innerHTML = textoPrazo(Math.min(ms, Date.now())); return; }
    if (el.classList.contains("pick-q")) {
      const box = el.closest(".picker").querySelector(".opts");
      const arr = el.value.trim().length >= 2 ? filtrarPacientes(el.value, 8) : [];
      box.innerHTML = arr.map((p, i) => `<div class="opt ${i === 0 ? "sel" : ""}" data-id="${p.id}">${av(p.nome, "s")}<span>${esc(p.nome)}</span><small>${arr.some(q => q !== p && norm(q.nome) === norm(p.nome)) && temTel(p) ? `cel. final ${so(p.telefone).slice(-4)}` : temTel(p) ? "WhatsApp ✓" : ""}</small></div>`).join("") ||
        (el.value.trim().length >= 2 ? `<div class="opt" style="cursor:default;color:var(--muted)">Não encontrei. Cadastre em Nova paciente.</div>` : "");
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
    if (e.target.id === "agendaPdf" && e.target.files[0]) { await lerRelatorioArquivo(e.target.files[0]); e.target.value = ""; }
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
      const b = e.target.querySelector("[type=submit]"); if (b) { b.disabled = true; b.textContent = "Entrando..."; }
      try { const u = await DB.entrar(fd.get("perfil"), fd.get("senha")); await iniciar(MODO === "demo" ? (fd.get("perfil") === "livia" ? "Dra. Lívia" : fd.get("perfil") === "contador" ? "Contador" : "Equipe") : u); }
      catch (err) { $("#loginErro").textContent = err.message; const s = $("#loginSenha"); if (s) { s.select(); } }
      if (b) { b.disabled = false; b.textContent = "Entrar"; }
      return;
    }
    const f = e.target.closest("form[data-form]");
    if (!f) return;
    if (f.dataset.form === "frete") { calcularFrete(f); return; }
    if (f.dataset.form === "envio") return;
    if (f.dataset.form === "recConfirmar") {
      const bt = f.querySelector("[type=submit]"); bt.disabled = true;
      try { await DB.senhaFn({ acao: "confirmar", codigo: new FormData(f).get("codigo") }); fecharModal(); toast("Pronto ✓ · \"Esqueci a senha\" ativado para " + (S.eu || "este perfil")); }
      catch (er) { toast("⚠️ " + er.message); } finally { bt.disabled = false; }
      return;
    }
    if (f.dataset.form === "esqueci") {
      const fd = new FormData(f), a = fd.get("nova") || "", b2 = fd.get("nova2") || "", perfil = fd.get("perfil");
      if (!perfil) { toast("Escolha Dra. Lívia ou Equipe"); return; }
      if (so(fd.get("codigo")).length !== 6) { toast("O código tem 6 números"); return; }
      if (a.length < 10 || !/[a-zA-Z]/.test(a) || !/\d/.test(a)) { toast("Senha nova: 10 caracteres ou mais, com letras e números"); return; }
      if (a !== b2) { toast("As duas senhas não estão iguais"); return; }
      const bt = f.querySelector("[type=submit]"); bt.disabled = true;
      try {
        await DB.senhaFn({ acao: "redefinir", perfil, codigo: so(fd.get("codigo")), nova: a });
        fecharModal(); const r = $(`#loginForm [name=perfil][value=${perfil}]`); if (r) r.checked = true; $("#senhaBox").classList.remove("hidden");
        $("#loginSenha").value = ""; $("#loginSenha").focus(); toast("Senha trocada ✓ · entre com a senha nova");
      } catch (er) { toast("⚠️ " + er.message); } finally { bt.disabled = false; }
      return;
    }
    if (f.dataset.form === "senha") {
      const fd = new FormData(f), a = fd.get("nova") || "", b2 = fd.get("nova2") || "";
      if (a.length < 10) { toast("Use pelo menos 10 caracteres"); return; }
      if (!/[a-zA-Z]/.test(a) || !/\d/.test(a)) { toast("Misture letras e números"); return; }
      if (a !== b2) { toast("As duas senhas não estão iguais"); return; }
      const bt = f.querySelector("[type=submit]"); bt.disabled = true;
      try { await DB.trocarSenha(a); f.reset(); fecharModal(); toast("Senha trocada ✓ · use a nova no próximo login"); if (S.pedirAut) { S.pedirAut = false; setTimeout(pedirAutenticador, 1200); } } catch (er) { toast("⚠️ " + er.message); } finally { bt.disabled = false; }
      return;
    }
    if (f.dataset.form === "pedirNota") {
      const fd = new FormData(f), g = k => (fd.get(k) || "").toString().trim(), num = v => { const x = parseFloat(String(v).replace(/\./g, "").replace(",", ".")); return isNaN(x) ? null : x; };
      const id = g("id"), pid = g("paciente_id"); if (!pid && !id) { toast("Escolha a paciente"); return; }
      const outro = !!fd.get("outro");
      const row = { paciente_id: pid || null, nome: g("nome_nota").replace(/\s+/g, " ") || (S.pacientes.find(p => p.id === pid) || {}).nome || "", procedimento: g("procedimento") || NF_PROC[0], valor: num(g("valor")), valor_kit: /kit/i.test(g("procedimento")) ? num(g("valor_kit")) : null,
        data_consulta: g("data_consulta") || null, cpf: so(g("cpf")) || null, nascimento: g("nascimento") || null, telefone: so(g("telefone")) || null, email: g("email") || null, cep: so(g("cep")) || null, rua: g("rua") || null, numero: g("numero") || null, complemento: g("complemento") || null,
        bairro: g("bairro") || null, cidade: g("cidade") || null, uf: g("uf").toUpperCase() || null, pagador_nome: outro ? g("pagador_nome") || null : null, pagador_cpf: outro ? so(g("pagador_cpf")) || null : null, obs: g("obs") || null };
      const bt = f.querySelector("[type=submit]"); bt.disabled = true;
      try {
        if (id) await DB.alterar("notas", id, row); else await DB.inserir("notas", [{ ...row, status: "pendente", pedida_em: nowISO(), pedida_por: S.eu || null }]);
        // o que foi informado na nota também completa a ficha da paciente (só o que estiver vazio lá)
        const pp = S.pacientes.find(p => p.id === pid);
        if (pp) { const pt = {}; ["cpf", "nascimento", "email", "cep", "rua", "numero", "complemento", "bairro", "cidade", "uf"].forEach(k => { if (row[k] && !pp[k]) pt[k] = row[k]; }); if (Object.keys(pt).length) await DB.alterar("pacientes", pid, pt).catch(e => console.warn(e)); }
        // e completa as outras notas pendentes da mesma pessoa (só o que estiver vazio nelas)
        let outras = 0; const base = id && S.notas.find(x => x.id === id);
        if (base) for (const x of mesmasNF({ ...base, ...row })) { if (x.id === id) continue; const pt = {};
          ["cpf", "nascimento", "telefone", "email", "cep", "rua", "numero", "complemento", "bairro", "cidade", "uf"].forEach(k => { if (row[k] && !x[k]) pt[k] = row[k]; });
          if (Object.keys(pt).length) { await DB.alterar("notas", x.id, pt).catch(e => console.warn(e)); outras++; } }
        await carregar(); fecharModal(); render(true); const falta = faltaNF(row);
        toast((falta.length ? `Pedido salvo · falta ${falta.join(", ")} para ir ao contador` : id ? "Pedido atualizado ✓" : "Pedido enviado para o contador ✓") + (outras ? ` · ${outras === 1 ? "outra nota" : outras + " outras notas"} da pessoa também ${outras === 1 ? "completada" : "completadas"}` : ""));
      } catch (er) { toast("⚠️ " + er.message); bt.disabled = false; }
      return;
    }
    if (f.dataset.form === "telNF") {
      const fd = new FormData(f), n = S.notas.find(x => x.id === fd.get("id")), tel = so(fd.get("telefone") || ""); if (!n) return;
      if (tel.length < 10) { toast("Confira o número com DDD"); return; }
      const h = waTexto(tel, msgCobrarNF(n)); fecharModal(); abrirWA(h);
      try { for (const x of mesmasNF(n)) if (!x.telefone) { await DB.alterar("notas", x.id, { telefone: tel }); x.telefone = tel; }
        const pp = n.paciente_id && S.pacientes.find(p => p.id === n.paciente_id); if (pp && !pp.telefone) { await DB.alterar("pacientes", pp.id, { telefone: tel }); pp.telefone = tel; }
        render(true); } catch (er) { console.warn(er); }
      return;
    }
    if (f.dataset.form === "emitirNF") {
      const fd = new FormData(f), id = fd.get("id"), nnf = (fd.get("numero_nf") || "").toString().trim(); if (!nnf) return;
      const n = S.notas.find(x => x.id === id);
      try { await DB.alterar("notas", id, { status: "emitida", numero_nf: nnf, emitida_em: nowISO(), emitida_por: S.eu || null }); await carregar(); fecharModal(); render(true); toast(`NF ${numNF(nnf)} de ${primeiroNome(n ? n.nome : "")} registrada ✓`); }
      catch (er) { toast("⚠️ " + er.message); }
      return;
    }
    if (f.dataset.form === "liberar") {
      const fd = new FormData(f), t = S.tarefas.find(x => x.id === fd.get("id")); if (!t) return;
      const bt = f.querySelector("[type=submit]"); bt.disabled = true;
      try { await DB.alterar("tarefas", t.id, { proposta_data: fd.get("dia") || null, proposta_hora: horaMsgAg(fd) || null, proposta_local: localMsgAg(fd) || null, liberada_em: nowISO(), prazo: new Date(Date.now() + 2 * D).toISOString() });
        await carregar(); fecharModal(); render(true); toast(`Data enviada para a equipe agendar ✓ · ${primeiroNome(pac(t.paciente_id).nome)}`); }
      catch (er) { toast("⚠️ " + er.message); bt.disabled = false; }
      return;
    }
    if (f.dataset.form === "comentario") {
      const fd = new FormData(f), t = S.tarefas.find(x => x.id === fd.get("id")), tx = (fd.get("texto") || "").trim(); if (!t || !tx) return;
      const bt = f.querySelector("[type=submit]"); bt.disabled = true;
      try { await DB.alterar("tarefas", t.id, { comentarios: [...notas(t), { texto: tx, por: S.eu || null, em: nowISO() }] }); await carregar(); fecharModal(); render(true); toast("Comentário salvo ✓"); }
      catch (er) { toast("⚠️ " + er.message); bt.disabled = false; }
      return;
    }
    if (S.espiar) { toast("👀 Só visualização."); return; }
    if (f.dataset.form === "pontoDia") { salvarPontoDia(f); return; }
    if (f.dataset.form === "pontoJornada") { salvarJornada(f); return; }
    if (f.dataset.form === "demanda") {
      const fd = new FormData(f), freq = fd.get("freq") || "uma", id = fd.get("id");
      const row = { texto: (fd.get("texto") || "").trim(), freq, dias: freq === "semana" ? fd.getAll("dias").map(Number) : null,
        dia_mes: freq === "mes" ? Math.min(31, Math.max(1, +fd.get("dia_mes") || 1)) : null, data: freq === "uma" ? (fd.get("data") || ymd(new Date())) : null };
      if (!row.texto) return;
      if (freq === "semana" && !row.dias.length) { toast("Escolha pelo menos um dia da semana"); return; }
      try { if (id) await DB.alterar("demandas", id, row); else await DB.inserir("demandas", [{ ...row, ativa: true, por: S.eu || null }]);
        await carregar(); fecharModal(); render(true); toast(id ? "Pedido atualizado ✓" : "Pedido enviado para a equipe ✓"); } catch (er) { toast("⚠️ " + er.message); }
      return;
    }
    if (f.dataset.form === "rotinaExtra") {
      const tx = (new FormData(f).get("texto") || "").trim(); if (!tx) return;
      try { await DB.inserir("rotina", [{ dia: ymd(new Date()), chave: "extra:" + uid(), texto: tx }]); await carregar(); render(true); toast("Tarefa adicionada para hoje"); } catch (er) { toast("⚠️ " + er.message); }
      return;
    }
    const pid = f.querySelector("[name=paciente_id]"); if (pid && pid.value) usarRecente(pid.value);
    const b = f.querySelector("[type=submit]"); if (b) b.disabled = true;
    const exp = f.closest("[data-exp]");
    if (document.activeElement) document.activeElement.blur();
    if (f.dataset.form === "responder") delete S.rascunho[f.querySelector("[name=id]").value];
    await salvar(f.dataset.form, new FormData(f), f);
    if (exp) { S.aberto = null; render(true); }
    if (b && b.isConnected) b.disabled = false;
  });

  /* ================= interações de app ================= */
  const semMovimento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Tema: automático (segue o celular), claro ou escuro
  function aplicarTema(t) {
    const r = document.documentElement;
    if (t === "claro") r.dataset.theme = "light"; else if (t === "escuro") r.dataset.theme = "dark"; else delete r.dataset.theme;
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = getComputedStyle(document.body).backgroundColor || "#5E2F5A";
  }
  try { S.tema = localStorage.getItem("livia_tema") || "auto"; } catch (e) { S.tema = "auto"; }
  aplicarTema(S.tema);

  // Deslizar a paciente: para a direita resolve (o botão principal), para a esquerda edita
  (() => {
    let row = null, x0 = 0, y0 = 0, dx = 0, modo = "", acaoBtn = null;
    const LIM = 90, MAX = 130;
    document.addEventListener("touchstart", e => {
      const r = e.target.closest(".row[data-card]"); if (S.espiar || !r || e.target.closest("input,textarea,select,.exp") || $("#modalCard")) return;
      row = r; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; modo = "";
      acaoBtn = r.querySelector(".acts .acao.cheia");
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (!row) return;
      const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
      if (!modo) { if (Math.abs(mx) < 10 && Math.abs(my) < 10) return; modo = Math.abs(mx) > Math.abs(my) * 1.3 ? "h" : "v"; }
      if (modo !== "h") return;
      dx = Math.max(-MAX, Math.min(MAX, mx));
      if (dx > 0 && !acaoBtn) dx = Math.min(dx, 24); // sem ação principal: só um "elástico"
      row.classList.add("sw"); row.classList.toggle("sw-dir", dx > 0); row.classList.toggle("sw-esq", dx < 0);
      row.classList.toggle("sw-pronto", Math.abs(dx) >= LIM && (dx < 0 || acaoBtn));
      row.dataset.sw = dx > 0 ? (acaoBtn ? acaoBtn.textContent.trim() : "") : "Editar";
      row.style.setProperty("--sx", dx + "px");
    }, { passive: true });
    document.addEventListener("touchend", () => {
      if (!row) return;
      const r = row, d = dx, btn = acaoBtn; row = null;
      r.style.setProperty("--sx", "0px"); r.classList.remove("sw-pronto");
      setTimeout(() => r.classList.remove("sw", "sw-dir", "sw-esq"), 220);
      if (modo !== "h") return;
      try { if (Math.abs(d) >= LIM) { localStorage.setItem("livia_dica_sw", "1"); if (navigator.vibrate) navigator.vibrate(12); } } catch (e) { }
      if (d >= LIM && btn) btn.click();
      else if (d <= -LIM) { const id = r.dataset.card; if (S.tarefas.some(t => t.id === id)) modalEditar(id); }
    });
  })();

  // Cartão "Próxima": arrasta como uma carta. Direita resolve, esquerda deixa para depois
  (() => {
    let c = null, x0 = 0, y0 = 0, dx = 0, modo = "";
    const LIM = 100;
    document.addEventListener("touchstart", e => {
      const f = e.target.closest(".foco[data-foco]"); if (!f || e.target.closest("a") || $("#modalCard")) return;
      c = f; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; modo = "";
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (!c) return;
      const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
      if (!modo) { if (Math.abs(mx) < 10 && Math.abs(my) < 10) return; modo = Math.abs(mx) > Math.abs(my) * 1.2 ? "h" : "v"; }
      if (modo !== "h") return;
      dx = mx; c.classList.add("arrasta");
      c.style.setProperty("--fx", dx + "px"); c.style.setProperty("--fr", (dx / 22) + "deg");
      if (!S.espiar) { c.classList.toggle("vai-ok", dx >= LIM); c.classList.toggle("vai-dep", dx <= -LIM && !!c.querySelector(".foco-pula")); }
    }, { passive: true });
    document.addEventListener("touchend", () => {
      if (!c) return;
      const f = c, d = dx; c = null;
      f.classList.remove("arrasta", "vai-ok", "vai-dep"); f.style.setProperty("--fx", "0px"); f.style.setProperty("--fr", "0deg");
      if (modo !== "h") return;
      if (S.espiar) { if (Math.abs(d) >= LIM) navFoco(d < 0 ? 1 : -1); return; }
      if (d >= LIM) { try { navigator.vibrate && navigator.vibrate(12); } catch (e) { } f.querySelector(".foco-ok").click(); }
      else if (d <= -LIM && f.querySelector(".foco-pula")) pularFoco();
    });
  })();

  // 26 · Voltar ao topo: aparece depois de rolar bastante
  (() => {
    const bt = document.createElement("button"); bt.className = "topo-bt"; bt.setAttribute("aria-label", "Voltar ao topo"); bt.innerHTML = ic("seta");
    bt.onclick = () => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    document.body.appendChild(bt);
    let pend = false;
    window.addEventListener("scroll", () => { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; bt.classList.toggle("on", window.scrollY > 700 && !$("#app").classList.contains("hidden")); }); }, { passive: true });
  })();

  // iPhone: depois que o teclado abre e fecha, a barra de baixo às vezes fica "solta" no meio da tela.
  // Some enquanto o teclado está aberto e, quando fecha, força o iPhone a recolocar a barra no rodapé.
  (() => {
    const vv = window.visualViewport;
    const recoloca = () => { const tb = $("#tabbar"); if (!tb) return; window.scrollTo(window.scrollX, window.scrollY); tb.style.display = "none"; void tb.offsetHeight; tb.style.display = ""; };
    const teclado = () => !!vv && window.innerHeight - vv.height > 150;
    let aberto = false;
    const olha = () => { const t = teclado(); document.body.classList.toggle("teclado-aberto", t); if (aberto && !t) setTimeout(recoloca, 60); aberto = t; };
    if (vv) { vv.addEventListener("resize", olha); vv.addEventListener("scroll", olha); }
    document.addEventListener("focusout", () => setTimeout(() => { if (!teclado()) recoloca(); }, 250));
    window.addEventListener("orientationchange", () => setTimeout(recoloca, 400));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) setTimeout(recoloca, 200); });
  })();

  // Puxar a tela para baixo para atualizar
  (() => {
    let y0 = null, dy = 0; const ind = document.createElement("div"); ind.className = "ptr"; ind.innerHTML = ic("reabrir"); document.body.appendChild(ind);
    document.addEventListener("touchstart", e => { y0 = window.scrollY <= 0 && !$("#modalCard") && !$("#app").classList.contains("hidden") ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0);
      if (dy < 8) return; const k = Math.min(1, dy / 90);
      ind.style.opacity = k; ind.style.transform = `translate(-50%, ${Math.min(dy, 110) * .6}px) rotate(${dy * 2.4}deg)`; ind.classList.toggle("pronto", dy >= 90);
    }, { passive: true });
    document.addEventListener("touchend", async () => {
      if (y0 == null) return; const ok = dy >= 90; y0 = null;
      if (!ok) { ind.style.opacity = 0; ind.style.transform = "translate(-50%, 0)"; return; }
      ind.classList.add("girando");
      try { if (MODO !== "artefato") await carregar(); render(); toast("Atualizado ✓"); } catch (e) { toast("⚠️ Sem conexão"); }
      setTimeout(() => { ind.classList.remove("girando", "pronto"); ind.style.opacity = 0; ind.style.transform = "translate(-50%, 0)"; }, 350);
    });
  })();

  // Jornada da consulta paga: Pagou → Lâmina chegou → Agendada
  function jornada(t) {
    const e = etapa(t), pg = pendente(t);
    const passos = [
      { n: "Pagou", feito: !!t.pago_em || (!pg && !!laminaEm(t)), atual: pg && !!laminaEm(t), alerta: pg, sub: pg ? PAG[t.pagamento] : t.pago_em ? dm(t.pago_em) : "" },
      { n: "Lâmina chegou", feito: !!laminaEm(t), atual: e === "aguardando", sub: laminaEm(t) ? dm(laminaEm(t)) : "aguardando" },
      { n: "Agendada", feito: e === "feita", atual: e === "agendar", sub: e === "feita" ? dm(agendadaEm(t) || t.concluida_em) : e === "agendar" ? "falta agendar" : "" }
    ];
    return `<div class="jornada">${passos.map((p, i) => `<div class="pj ${p.feito ? "feito" : ""} ${p.atual ? "atual" : ""} ${p.alerta ? "alerta" : ""}">
      <span class="pt">${p.feito ? ic("check", "xs") : i + 1}</span><b>${p.n}</b><small>${esc(p.sub)}</small></div>`).join(`<span class="lig"></span>`)}</div>${t.tipo === "acompanhamento" && t.status !== "concluida" && (e === "agendar" || e === "pagar") ? `<div class="jor-msg">${botaoMsg(t)}<small>${t[campoMsg(t)] ? "marcou sem querer? toque para desmarcar" : "toque quando enviar a mensagem"}</small></div>` : ""}`;
  }

  // Resumo dos últimos 7 dias (gráfico de barras + números)
  function resumoSemana() {
    const dias = [...Array(7)].map((_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i)); return d; });
    const noDia = (iso, d) => { if (!iso) return false; const x = new Date(String(iso).length === 10 ? iso + "T12:00" : iso); return x >= d && x < new Date(d.getTime() + D); };
    const semana = iso => iso && new Date(String(iso).length === 10 ? iso + "T12:00" : iso) >= dias[0];
    const resolvidos = dias.map(d => S.tarefas.filter(t => noDia(t.concluida_em, d)).length + S.tarefas.filter(t => noDia(t.lamina_info_em, d)).length);
    const retornos = S.tarefas.filter(t => t.tipo === "feedback" && t.status === "concluida" && semana(t.concluida_em));
    const laminas = S.tarefas.filter(t => semana(t.lamina_info_em || null)).length;
    const agendadas = S.tarefas.filter(t => t.tipo === "acompanhamento" && !t.so_lamina && t.status === "concluida" && semana(agendadaEm(t) || t.concluida_em)).length;
    const medio = retornos.length ? Math.round(retornos.reduce((s, t) => s + (new Date(t.concluida_em) - new Date(t.data_ref)), 0) / retornos.length / H) : null;
    const max = Math.max(1, ...resolvidos), W = 300, Hh = 110, bw = 26, gap = (W - bw * 7) / 6, base = 92;
    const barras = resolvidos.map((v, i) => { const h = v ? Math.max(6, (v / max) * 76) : 0, x = i * (bw + gap), hoje = i === 6;
      const nome = dias[i].toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "");
      return `<g class="bar ${hoje ? "hoje" : ""}" tabindex="0"><title>${nome} ${dias[i].getDate()}/${dias[i].getMonth() + 1}: ${v} ${v === 1 ? "resolvido" : "resolvidos"}</title>
        <rect class="hit" x="${x - gap / 2}" y="0" width="${bw + gap}" height="${Hh}" fill="transparent"/>
        ${h ? `<path class="b" d="M${x},${base} v-${h - 4} q0,-4 4,-4 h${bw - 8} q4,0 4,4 v${h - 4} z"/>` : `<rect class="zero" x="${x}" y="${base - 2}" width="${bw}" height="2" rx="1"/>`}
        ${v && (v === max || hoje) ? `<text class="val" x="${x + bw / 2}" y="${base - h - 6}" text-anchor="middle">${v}</text>` : ""}
        <text class="dia" x="${x + bw / 2}" y="${Hh - 2}" text-anchor="middle">${hoje ? "hoje" : nome}</text></g>`; }).join("");
    return `<section class="card semana"><h3>${ic("spark", "sm")}Últimos 7 dias<span class="sp"></span><span class="muted" style="font-weight:600;font-size:12.5px">resolvidos por dia</span></h3>
      <svg viewBox="-4 0 ${W + 8} ${Hh}" class="graf" role="img" aria-label="Itens resolvidos por dia nos últimos 7 dias: ${resolvidos.join(", ")}"><line class="base" x1="-4" x2="${W + 4}" y1="${base}" y2="${base}"/>${barras}</svg>
      <div class="sem-nums"><div><b class="num">${retornos.length}</b><span>${plural(retornos.length, "retorno feito", "retornos feitos")}</span></div>
        <div><b class="num">${laminas}</b><span>${plural(laminas, "lâmina chegou", "lâminas chegaram")}</span></div>
        <div><b class="num">${agendadas}</b><span>${plural(agendadas, "consulta agendada", "consultas agendadas")}</span></div>
        <div><b class="num">${medio == null ? "–" : medio + "h"}</b><span>tempo médio de retorno</span></div></div></section>`;
  }

  // Comemoração quando a fila zera
  function comemorar() {
    if (semMovimento()) return toast("Tudo em dia! 🎉");
    const h = $(".hero"); const r = h ? h.getBoundingClientRect() : { left: innerWidth / 2, top: 120, width: 0, height: 0 };
    const alvo = { getBoundingClientRect: () => r };
    confete(alvo); setTimeout(() => confete(alvo), 180);
    toast("Tudo em dia! 🎉");
  }

  // Android/Chrome: guarda o convite de instalação para o botão em "Mais"
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); S.instalar = e; });

  /* ================= tela de entrada ================= */
  function prepararLogin() {
    let ult = ""; try { ult = localStorage.getItem("livia_perfil") || ""; } catch (e) { }
    const r = ult && $(`#loginForm [name=perfil][value=${ult}]`); if (r) { r.checked = true; $("#senhaBox").classList.remove("hidden"); }
    const u = $("#loginUser"); if (u && r) u.value = ult === "livia" ? "Dra. Lívia" : ult === "contador" ? "Contador" : "Equipe";
    if (MODO === "demo") $("#loginSenha").value = "demo";
    const eb = $("#esqueciBt"); if (eb) eb.hidden = MODO !== "supabase";
  }
  document.addEventListener("change", e => {
    if (e.target.name === "perfil") { const u = $("#loginUser"); if (u) u.value = e.target.value === "livia" ? "Dra. Lívia" : e.target.value === "contador" ? "Contador" : "Equipe"; $("#senhaBox").classList.remove("hidden"); $("#loginErro").textContent = ""; setTimeout(() => $("#loginSenha").focus(), 50); }
  });
  document.addEventListener("click", e => {
    const v = e.target.closest("[data-ver-senha]"); if (!v) return;
    const i = $("#loginSenha"); i.type = i.type === "password" ? "text" : "password"; v.setAttribute("aria-pressed", i.type === "text");
  });

  /* ================= início ================= */
  async function iniciar(user) {
    S.eu = user || "";
    if (/contador/i.test(S.eu)) { S.tab = "notas"; S.visao = "contador"; }
    try { S.visao = localStorage.getItem("livia_visao") || S.visao; } catch (e) { }
    if (MODO === "supabase") setInterval(async () => { if (!(await DB.sessao())) location.reload(); }, 60 * 60e3); // derruba após 10 dias
    $("#login").classList.add("hidden"); $("#app").classList.remove("hidden");
    renderCasca();
    // pedido de segurança: troca de senha obrigatória no próximo acesso
    if (DB.precisaTrocar) DB.precisaTrocar().then(sim => { if (sim) { S.pedirAut = true; setTimeout(() => modalTrocaObrigatoria(), 900); } else setTimeout(pedirAutenticador, 1500); }).catch(() => { });
    $("#view").innerHTML = `<div class="sk"><div class="sk-hero"></div><div class="sqs">${'<div class="sk-sq"></div>'.repeat(4)}</div><div class="sk-row"></div><div class="sk-row"></div><div class="sk-row"></div></div>`;
    if (MODO === "artefato") {
      // os dados chegam ao vivo: quando alguém da equipe lança algo, a tela atualiza sozinha
      let pronto = false, t;
      const lento = setTimeout(() => { if (!pronto) $("#view").innerHTML = `<p class="expl" style="padding:40px 4px">Os dados estão demorando para chegar. Confira a internet; a tela atualiza sozinha.</p>`; }, 10e3);
      DB.assinar(ok => {
        if (!ok) return;
        const primeira = !pronto; if (primeira) { pronto = true; clearTimeout(lento); }
        clearTimeout(t); t = setTimeout(async () => { await carregar(); avisarNovasPendencias(); if (primeira) S.entrar = true; if (!(S.tab === "importar" && S.imp)) render(primeira); }, 60);
      }, e => { clearTimeout(lento); $("#view").innerHTML = `<div class="group">${vazio("Sem acesso aos dados", `<span>Peça a quem compartilhou esta página acesso de Colaborador. (${esc(e && e.code || "erro")})</span>`, "user", false)}</div>`; });
    } else {
      try { await carregar(); avisarNovasPendencias(); S.entrar = true; render(true); } catch (e) { $("#view").innerHTML = `<p class="erro">Erro ao carregar: ${esc(e.message)}</p>`; }
      if (MODO === "supabase") {
        // ao vivo: o que a Dra. ou a equipe marcar aparece aqui sozinho
        const recarregar = async () => { if (S.tab === "importar" && S.imp) return; try { await carregar(); avisarNovasPendencias(); render(); } catch (e) { } };
        try { DB.aoVivo(recarregar); } catch (e) { console.warn(e); }
        // ao voltar para o app (celular), atualiza
        document.addEventListener("visibilitychange", () => { if (!document.hidden) recarregar(); });
      }
    }
    // atualiza relógios (anéis e prazos) a cada minuto
    setInterval(() => { if (!modalAberto() && !S.aberto && S.tab !== "importar") render(); }, 60e3);
  }
  (async () => {
    // Dentro do Claude (link do artefato) usa o banco da página; fora dele (site próprio) usa o Supabase
    if (window.claude && typeof window.claude.use === "function") {
      $("#app").classList.remove("hidden"); $("#view").innerHTML = `<p class="expl" style="padding:40px 4px">Conectando...</p>`;
      const [db, userNs] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
      if (db) {
        MODO = "artefato"; DB = artDB(db, userNs);
        const me = userNs ? await userNs.me() : null;
        return iniciar((me && me.name) || "");
      }
      $("#view").innerHTML = `<div class="group" style="margin-top:20px">${vazio("Sem acesso aos dados", "<span>Entre na sua conta Claude e peça a quem compartilhou esta página acesso de Colaborador.</span>", "user", false)}</div>`;
      return;
    } else if (CFG.supabaseUrl && CFG.supabaseAnonKey) { MODO = "supabase"; DB = supaDB(); }
    else { MODO = "demo"; DB = demoDB(); }
    prepararLogin();
    const u = await DB.sessao();
    if (u) iniciar(MODO === "demo" ? "Equipe" : u); else $("#login").classList.remove("hidden");
  })();
})();
