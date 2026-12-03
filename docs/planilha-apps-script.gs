/**
 * Liga a planilha de Notas Fiscais ao app (botão "Atualizar com a planilha").
 * Como instalar (uma vez só):
 *  1. Na planilha: Extensões → Apps Script. Apague o que tiver e cole este código.
 *  2. Troque COLE_AQUI_O_CODIGO pelo código secreto que o Claude te passou. Salve (ícone de disquete).
 *  3. Implantar → Nova implantação → tipo "App da Web".
 *     Executar como: Eu · Quem pode acessar: Qualquer pessoa → Implantar → Autorizar acesso.
 *  4. Copie o link do "App da Web" (termina em /exec) e mande para o Claude.
 * Só quem tem o código secreto consegue ler. Ele não altera nada na planilha.
 */
const CODIGO = "COLE_AQUI_O_CODIGO";

function doGet(e) {
  if (!e || !e.parameter || e.parameter.token !== CODIGO) return saida({ erro: "código inválido" });
  const tz = Session.getScriptTimeZone(), linhas = [];
  SpreadsheetApp.getActive().getSheets().forEach(function (sh) {
    if (sh.isSheetHidden() || /modelo/i.test(sh.getName()) || sh.getLastRow() < 6) return;
    if (!/paciente/i.test(String(sh.getRange(5, 2).getDisplayValue()))) return; // só as abas no formato "Data · Paciente · Procedimento · Valor · Status · Nº NF"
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
  return saida({ linhas: linhas });
}
function saida(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
