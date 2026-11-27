/* ===== CONFIGURAÇÃO · Acompanhamento de Pacientes da Dra. Lívia =====
   1. Crie o projeto no Supabase e rode supabase/schema.sql (ver LEIA-ME.md).
   2. Copie a "Project URL" e a chave "anon public" em Settings > API.
   3. Cole abaixo. Enquanto estiver vazio, o sistema abre em MODO DEMONSTRAÇÃO
      (dados de exemplo, salvos só neste navegador).
   A chave "anon" pode ficar aqui: sem login ninguém acessa os dados (RLS).
   NUNCA cole aqui a chave "service_role". */
window.CONSULTORIO = {
  nome: "Dra. Lívia",
  supabaseUrl: "",
  supabaseAnonKey: "",

  // Prazos (ajuste se a rotina mudar)
  prazoFeedbackHoras: 72,   // feedback ao paciente
  prazoDuvidaHoras: 48,     // retorno da Dra. sobre dúvidas
  prazoAgendarDias: 7,      // agendar consulta depois de receber a lâmina
  laminasPorPacote: 1       // valor sugerido ao lançar um pacote
};
