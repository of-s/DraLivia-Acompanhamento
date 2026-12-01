/* ===== CONFIGURAÇÃO · Acompanhamento de Pacientes da Dra. Lívia =====
   1. Crie o projeto no Supabase e rode supabase/schema.sql (ver LEIA-ME.md).
   2. Copie a "Project URL" e a chave "anon public" em Settings > API.
   3. Cole abaixo. Enquanto estiver vazio, o sistema abre em MODO DEMONSTRAÇÃO
      (dados de exemplo, salvos só neste navegador).
   A chave "anon" pode ficar aqui: sem login ninguém acessa os dados (RLS).
   NUNCA cole aqui a chave "service_role". */
window.CONSULTORIO = {
  nome: "Dra. Lívia",
  supabaseUrl: "https://blavlltjwefgamdbhlpo.supabase.co",
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJsYXZsbHRqd2VmZ2FtZGJobHBvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MTM2NjksImV4cCI6MjExMTM4OTY2OX0.WyhykyB08CAjeicmelk8BId8yUEtBAwAjAbnb5byQpI",

  // Prazos (ajuste se a rotina mudar)
  prazoFeedbackHoras: 72,   // feedback ao paciente
  prazoDuvidaHoras: 72,     // retorno da Dra. sobre dúvidas
  prazoAgendarDias: 7,      // agendar a consulta depois que a lâmina chega
  laminasPorPacote: 3,      // cada pacote tem 3 lâminas

  // Rotina do dia: onde a Dra. atende em cada dia (1 = segunda ... 5 = sexta)
  agendaSemana: { 1: "Online", 2: "Tijuca", 3: "Barra", 4: "Botafogo", 5: "Niterói (1x por mês)" },
  // Salas reservadas na Livance (dia da semana do atendimento)
  livance: [{ local: "Barra", dia: 3 }, { local: "Botafogo", dia: 4 }],
  livanceReservaDia: 1      // dia da semana em que se reservam as salas para daqui a 4 semanas (1 = segunda)
};
