/**
 * Liga a planilha de Notas Fiscais ao app (botão "Atualizar com a planilha").
 * Funciona mesmo sem ser a dona da planilha e mesmo ela sendo um arquivo Excel (.xlsx) no Drive:
 * o código fica na SUA conta do Google e lê o arquivo pelo seu Drive. A planilha não muda.
 *
 * Como instalar (uma vez só):
 *  1. Abra script.google.com → Novo projeto. Apague o que tiver e cole este código.
 *  2. Troque COLE_AQUI_O_CODIGO pelo código secreto que o Claude te passou e ARQUIVO pelo ID da planilha
 *     (o trecho do link entre /d/ e /edit).
 *  3. À esquerda, em "Serviços", toque em + → "Drive API" → Adicionar.
 *  4. Salve (disquete). Implantar → Nova implantação → tipo "App da Web".
 *     Executar como: Eu · Quem pode acessar: Qualquer pessoa → Implantar → Autorizar acesso.
 *  5. Copie o link do "App da Web" (termina em /exec) e mande para o Claude.
 * Para ATUALIZAR o código depois (o link continua o mesmo): cole o código novo mantendo as duas linhas
 * CODIGO e ARQUIVO que já estavam, salve e vá em Implantar → Gerenciar implantações → lápis (editar)
 * → Versão: "Nova versão" → Implantar.
 * Só quem tem o código secreto consegue ler. Ele não altera nada na planilha.
 *
 * Abas lidas: qualquer aba visível (menos as com "modelo" no nome) que tenha, nas 15 primeiras linhas,
 * um cabeçalho com a palavra "Paciente". As colunas são achadas pelo nome do cabeçalho
 * (Data, Paciente, Procedimento, Valor, Status, NF, Obs), em qualquer ordem.
 */
const CODIGO = "COLE_AQUI_O_CODIGO";
const ARQUIVO = "COLE_AQUI_O_ID_DA_PLANILHA";

function doGet(e) {
  if (!e || !e.parameter || e.parameter.token !== CODIGO) return saida({ erro: "código inválido" });
  const arq = DriveApp.getFileById(ARQUIVO);
  let ss, temp = null;
  if (arq.getMimeType() === MimeType.GOOGLE_SHEETS) ss = SpreadsheetApp.openById(ARQUIVO);
  else { // arquivo Excel: faz uma cópia temporária no formato do Google só para ler
    temp = Drive.Files.copy({ name: "temp · leitura NF app", mimeType: MimeType.GOOGLE_SHEETS }, ARQUIVO);
    ss = SpreadsheetApp.openById(temp.id);
  }
  try { const abas = []; const linhas = ler(ss, abas); return saida({ linhas: linhas, abas: abas }); }
  finally { if (temp) DriveApp.getFileById(temp.id).setTrashed(true); }
}

function sem(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim(); }

function ler(ss, abas) {
  const tz = Session.getScriptTimeZone(), linhas = [];
  ss.getSheets().forEach(function (sh) {
    const nomeAba = sh.getName();
    if (sh.isSheetHidden()) { abas.push({ aba: nomeAba, lida: false, motivo: "aba oculta" }); return; }
    if (/modelo/i.test(nomeAba)) { abas.push({ aba: nomeAba, lida: false, motivo: "aba modelo" }); return; }
    const ult = sh.getLastRow(), ultCol = Math.max(sh.getLastColumn(), 1);
    if (ult < 1) { abas.push({ aba: nomeAba, lida: false, motivo: "aba vazia" }); return; }
    // acha a linha do cabeçalho (a que tem "Paciente") nas 15 primeiras linhas
    const topo = sh.getRange(1, 1, Math.min(15, ult), ultCol).getDisplayValues();
    let lc = -1;
    for (let i = 0; i < topo.length; i++) if (topo[i].some(function (c) { return /paciente/.test(sem(c)); })) { lc = i; break; }
    if (lc < 0) { abas.push({ aba: nomeAba, lida: false, motivo: "não achei o cabeçalho com \"Paciente\"" }); return; }
    const cab = topo[lc].map(sem);
    const col = function (re, padrao) { for (let j = 0; j < cab.length; j++) if (re.test(cab[j])) return j; return padrao; };
    const C = { data: col(/^data|^dia/, 0), nome: col(/paciente/, 1), proc: col(/procedimento|servico/, 2), valor: col(/valor/, 3),
      status: col(/status|situacao/, 4), obs: col(/obs/, 7) };
    // colunas do número da nota: "Nota", "NF", "Nº da nota", "Número"... (todas; menos "NF em nome de / Pagador")
    const colsNF = [];
    for (let j = 0; j < cab.length; j++) if (/\b(nota|nf|numero|n[o.]?)\b/.test(cab[j]) && !/pagador|em nome|tomador|cpf/.test(cab[j]) && j !== C.status) colsNF.push(j);
    if (!colsNF.length) colsNF.push(5);
    const ini = lc + 2, n = ult - lc - 1; // primeira linha de dados (1-based) e quantas
    if (n < 1) { abas.push({ aba: nomeAba, lida: true, linhas: 0 }); return; }
    const rg = sh.getRange(ini, 1, n, ultCol), v = rg.getValues(), d = rg.getDisplayValues();
    let anterior = "", conta = 0;
    for (let i = 0; i < n; i++) {
      let nome = String(v[i][C.nome] || "").trim();
      if (!nome) continue;
      if (/^acima$/i.test(nome)) nome = anterior; else anterior = nome;
      const bruto = v[i][C.data];
      const dt = bruto instanceof Date ? Utilities.formatDate(bruto, tz, "yyyy-MM-dd") : "";
      const vv = v[i][C.valor];
      const valor = typeof vv === "number" ? vv : parseFloat(String(vv).replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", "."));
      linhas.push({ aba: nomeAba, linha: ini + i, data: dt, nome: nome, proc: String(v[i][C.proc] || ""), valor: isFinite(valor) ? valor : null,
        status: d[i][C.status] || "", nf: colsNF.map(function (j) { return String(d[i][j] || "").trim(); }).filter(function (x, k, arr) { return x && arr.indexOf(x) === k; }).join(" "), obs: d[i][C.obs] || "" });
      conta++;
    }
    abas.push({ aba: nomeAba, lida: true, linhas: conta, colunas: topo[lc].filter(String), colunaNota: colsNF.map(function (j) { return topo[lc][j] || ("coluna " + (j + 1)); }) });
  });
  return linhas;
}

function saida(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
