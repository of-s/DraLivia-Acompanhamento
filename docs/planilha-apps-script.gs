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
 * Só quem tem o código secreto consegue ler. Ele não altera nada na planilha.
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
  try { return saida({ linhas: ler(ss) }); }
  finally { if (temp) DriveApp.getFileById(temp.id).setTrashed(true); }
}

function ler(ss) {
  const tz = Session.getScriptTimeZone(), linhas = [];
  ss.getSheets().forEach(function (sh) {
    if (sh.isSheetHidden() || /modelo/i.test(sh.getName()) || sh.getLastRow() < 6) return;
    if (!/paciente/i.test(String(sh.getRange(5, 2).getDisplayValue()))) return; // só as abas "Data · Paciente · Procedimento · Valor · Status · Nº NF"
    const n = sh.getLastRow() - 5, rg = sh.getRange(6, 1, n, 8), v = rg.getValues(), d = rg.getDisplayValues();
    let anterior = "";
    for (let i = 0; i < n; i++) {
      let nome = String(v[i][1] || "").trim();
      if (!nome) continue;
      if (/^acima$/i.test(nome)) nome = anterior; else anterior = nome;
      const dt = v[i][0] instanceof Date ? Utilities.formatDate(v[i][0], tz, "yyyy-MM-dd") : "";
      const valor = typeof v[i][3] === "number" ? v[i][3] : parseFloat(String(v[i][3]).replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", "."));
      linhas.push({ aba: sh.getName(), linha: i + 6, data: dt, nome: nome, proc: String(v[i][2] || ""), valor: isFinite(valor) ? valor : null,
        status: d[i][4], nf: d[i][5], obs: d[i][7] });
    }
  });
  return linhas;
}

function saida(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
