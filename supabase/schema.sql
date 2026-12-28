-- =====================================================================
-- Acompanhamento de Pacientes · Dra. Lívia
-- Cole TUDO no Supabase > SQL Editor > New query > Run (uma vez só).
-- =====================================================================

-- PACIENTES (importadas do DS ou cadastradas à mão)
create table if not exists public.pacientes (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null,
  telefone    text,
  email       text,
  obs         text,
  criado_em   timestamptz not null default now(),
  criado_por  text default (auth.jwt() ->> 'email')
);
create index if not exists pacientes_nome_idx on public.pacientes (lower(nome));

-- PACOTES DE LÂMINAS (cada compra é uma linha; 3 pacotes = 3 linhas)
create table if not exists public.pacotes (
  id           uuid primary key default gen_random_uuid(),
  paciente_id  uuid not null references public.pacientes(id) on delete cascade,
  data_compra  date not null default current_date,
  qtd_laminas  int  not null default 3 check (qtd_laminas > 0),  -- sempre 3
  descricao    text,
  obs          text,
  criado_em    timestamptz not null default now(),
  criado_por   text default (auth.jwt() ->> 'email')
);

-- LÂMINAS (cada envio; desconta do pacote quando pacote_id estiver preenchido)
create table if not exists public.laminas (
  id           uuid primary key default gen_random_uuid(),
  paciente_id  uuid not null references public.pacientes(id) on delete cascade,
  pacote_id    uuid references public.pacotes(id) on delete set null,
  enviada_em   date not null default current_date,
  recebida_em  date,                       -- quando a paciente recebeu
  rastreio     text,
  obs          text,
  criado_em    timestamptz not null default now(),
  criado_por   text default (auth.jwt() ->> 'email')
);

-- TAREFAS: feedback 72h, dúvidas para a Dra., acompanhamento (agendar consulta)
create table if not exists public.tarefas (
  id             uuid primary key default gen_random_uuid(),
  paciente_id    uuid not null references public.pacientes(id) on delete cascade,
  tipo           text not null check (tipo in ('feedback','duvida','acompanhamento')),
  descricao      text,
  data_ref       timestamptz not null default now(),  -- consulta, pergunta ou recebimento da lâmina
  prazo          timestamptz,
  status         text not null default 'aberta'
                 check (status in ('aberta','aguardando_dra','respondida','agendada','concluida')),
  resposta       text,                       -- resposta da Dra. (dúvidas)
  data_consulta  timestamptz,                -- acompanhamento agendado
  lamina_id      uuid references public.laminas(id) on delete set null,
  concluida_em   timestamptz,
  criado_em      timestamptz not null default now(),
  criado_por     text default (auth.jwt() ->> 'email'),
  atualizado_em  timestamptz,
  atualizado_por text
);
-- Consultas pagas: pagamento, chegada da lâmina e pacote usado
alter table public.tarefas add column if not exists pagamento text
  check (pagamento in ('pago','pendente_lamina','pendente_consulta','pendente_complemento'));
alter table public.tarefas add column if not exists pago_em   timestamptz;
alter table public.tarefas add column if not exists forma_pagamento text check (forma_pagamento in ('pix','cartao'));
alter table public.pacotes add column if not exists forma_pagamento text check (forma_pagamento in ('pix','cartao'));
alter table public.tarefas add column if not exists lamina_em date;
alter table public.tarefas add column if not exists lamina_info_em  timestamptz;  -- quando a Dra./equipe informou no app
alter table public.tarefas add column if not exists lamina_info_por text;         -- 'dra' ou 'equipe'
alter table public.tarefas add column if not exists pacote_id uuid references public.pacotes(id) on delete set null;

create index if not exists tarefas_aberto_idx on public.tarefas (tipo, status, prazo);

-- Quem mexeu por último fica registrado automaticamente
create or replace function public.marca_atualizacao() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.atualizado_em  := now();
  new.atualizado_por := auth.jwt() ->> 'email';
  return new;
end $$;
drop trigger if exists tarefas_atualizacao on public.tarefas;
create trigger tarefas_atualizacao before update on public.tarefas
  for each row execute function public.marca_atualizacao();

-- SEGURANÇA (LGPD): só quem tem login criado por você acessa os dados
alter table public.pacientes enable row level security;
alter table public.pacotes   enable row level security;
alter table public.laminas   enable row level security;
alter table public.tarefas   enable row level security;

do $$
declare t text;
begin
  foreach t in array array['pacientes','pacotes','laminas','tarefas'] loop
    execute format('drop policy if exists equipe_%1$s on public.%1$s', t);
    execute format(
      'create policy equipe_%1$s on public.%1$s for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- Equipe logada lê e grava; ninguém sem login (anon) enxerga nada
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.pacientes, public.pacotes, public.laminas, public.tarefas to authenticated;
revoke all on public.pacientes, public.pacotes, public.laminas, public.tarefas from anon;

-- HISTÓRICO DE IMPORTAÇÕES DO DS (para ver a última e poder desfazer uma importação)
create table if not exists public.importacoes (
  id          uuid primary key default gen_random_uuid(),
  arquivo     text,
  em          timestamptz not null default now(),
  por         text,
  novas       int not null default 0,
  atualizadas int not null default 0,
  total       int not null default 0,
  criado_em   timestamptz not null default now(),
  criado_por  text default (auth.jwt() ->> 'email')
);
alter table public.pacientes add column if not exists importacao_id uuid references public.importacoes(id) on delete set null;
create index if not exists pacientes_importacao_idx on public.pacientes (importacao_id);
-- consulta: aqui só se informa que foi agendada (o horário fica no sistema de agendamento)
alter table public.tarefas add column if not exists agendada_em timestamptz;
alter table public.importacoes enable row level security;
drop policy if exists equipe_importacoes on public.importacoes;
create policy equipe_importacoes on public.importacoes for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.importacoes to authenticated;
revoke all on public.importacoes from anon;

-- ATUALIZAÇÃO AO VIVO: quando alguém marca algo, as outras telas abertas atualizam sozinhas
do $$
declare t text;
begin
  foreach t in array array['tarefas','pacotes','laminas','importacoes'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ROTINA DO DIA (checklist da secretária): cada linha = uma tarefa marcada como feita num dia
create table if not exists public.rotina (
  id          uuid primary key default gen_random_uuid(),
  dia         date not null,
  chave       text not null,          -- tarefa fixa (ex.: 'confirmar') ou 'extra:...' para tarefa só daquele dia
  texto       text,                   -- texto da tarefa extra
  feito_em    timestamptz,
  feito_por   text,
  criado_em   timestamptz not null default now(),
  criado_por  text default (auth.jwt() ->> 'email')
);
create index if not exists rotina_dia_idx on public.rotina (dia);
alter table public.rotina enable row level security;
drop policy if exists equipe_rotina on public.rotina;
create policy equipe_rotina on public.rotina for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.rotina to authenticated;
revoke all on public.rotina from anon;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='rotina') then
    alter publication supabase_realtime add table public.rotina;
  end if;
end $$;

-- PEDIDOS DA DRA. PARA A EQUIPE (aparecem na Rotina do dia conforme a frequência)
create table if not exists public.demandas (
  id          uuid primary key default gen_random_uuid(),
  texto       text not null,
  freq        text not null default 'uma' check (freq in ('uma','dia','semana','mes')),  -- só uma vez, todo dia, toda semana, todo mês
  dias        int[],          -- toda semana: dias da semana (1 = segunda ... 5 = sexta)
  dia_mes     int check (dia_mes between 1 and 31),  -- todo mês: dia do mês
  data        date,           -- só uma vez: a partir de quando aparece
  ativa       boolean not null default true,
  por         text,
  criado_em   timestamptz not null default now(),
  criado_por  text default (auth.jwt() ->> 'email')
);
alter table public.demandas enable row level security;
drop policy if exists equipe_demandas on public.demandas;
create policy equipe_demandas on public.demandas for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.demandas to authenticated;
revoke all on public.demandas from anon;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='demandas') then
    alter publication supabase_realtime add table public.demandas;
  end if;
end $$;

-- TRANCA: só as duas contas do consultório leem e gravam (mesmo que alguém crie outra conta, não vê nada)
do $$
declare t text;
begin
  foreach t in array array['pacientes','pacotes','laminas','tarefas','importacoes','rotina','demandas'] loop
    execute format('drop policy if exists equipe_%1$s on public.%1$s', t);
    execute format(
      'create policy equipe_%1$s on public.%1$s for all to authenticated
         using ((select auth.jwt() ->> ''email'') in (''livia@consultorio-livia.app'',''equipe@consultorio-livia.app''))
         with check ((select auth.jwt() ->> ''email'') in (''livia@consultorio-livia.app'',''equipe@consultorio-livia.app''))', t);
  end loop;
end $$;

-- LGPD: o consultório não guarda CPF (a coluna foi removida)
alter table public.pacientes drop column if exists cpf;

-- "ESQUECI A SENHA" COM AUTENTICADOR: o segredo de cada perfil fica aqui e só a função "senha" lê
create table if not exists public.recuperacao (
  perfil        text primary key check (perfil in ('livia','equipe','contador')),
  user_id       uuid not null,
  segredo       text not null,
  ativo         boolean not null default false,
  tentativas    int not null default 0,
  bloqueado_ate timestamptz,
  ultimo_passo  bigint,
  atualizado_em timestamptz not null default now()
);
alter table public.recuperacao enable row level security;
revoke all on public.recuperacao from anon, authenticated;
grant select, insert, update, delete on public.recuperacao to service_role;

-- AGENDA IMPORTADA DO RELATÓRIO DO DS (só para os gráficos; sem nome e sem observação de paciente)
create table if not exists public.agenda (
  id          uuid primary key default gen_random_uuid(),
  data        date not null,
  hora        text,
  agendado_em timestamptz,
  tipo        text,
  status      text,
  primeiro    boolean not null default false,
  unidade     text,
  obs         text,       -- só de bloqueios (feriado, cirurgia, unidade excepcional)
  arquivo     text,
  criado_em   timestamptz not null default now(),
  criado_por  text default (auth.jwt() ->> 'email')
);
create index if not exists agenda_data_idx on public.agenda (data);
alter table public.agenda enable row level security;
drop policy if exists equipe_agenda on public.agenda;
create policy equipe_agenda on public.agenda for all to authenticated
  using ((select auth.jwt() ->> 'email') in ('livia@consultorio-livia.app','equipe@consultorio-livia.app'))
  with check ((select auth.jwt() ->> 'email') in ('livia@consultorio-livia.app','equipe@consultorio-livia.app'));
grant select, insert, update, delete on public.agenda to authenticated;
revoke all on public.agenda from anon;
-- nome da paciente no relatório (para ver quem faltou / quem são); ligação com a ficha quando o nome bate
alter table public.agenda add column if not exists paciente text;
alter table public.agenda add column if not exists paciente_id uuid references public.pacientes(id) on delete set null;
-- mensagem de agendamento enviada no WhatsApp (dia, hora e unidade propostos)
alter table public.tarefas add column if not exists msg_enviada_em timestamptz;
alter table public.tarefas add column if not exists proposta_data date;
alter table public.tarefas add column if not exists proposta_hora text;
alter table public.tarefas add column if not exists proposta_local text;
alter table public.tarefas add column if not exists so_lamina boolean not null default false; -- lâmina paga dentro do acompanhamento: não vai para Agendar
alter table public.tarefas add column if not exists aviso_recebida_em timestamptz; -- paciente avisada de que a lâmina chegou (acompanhamento)
alter table public.tarefas add column if not exists cobrado_em timestamptz; -- cobrança de pagamento enviada no WhatsApp
alter table public.tarefas add column if not exists comentarios jsonb not null default '[]'::jsonb; -- comentários da equipe/Dra. em cada pendência
-- depois do pagamento: lâmina → a Dra. dá o retorno da análise; consulta/complemento → a Dra. libera a data e a equipe agenda
alter table public.tarefas add column if not exists analise_pendente boolean not null default false;
alter table public.tarefas add column if not exists liberada_em timestamptz;
-- notas fiscais: ver migração notas_fiscais_e_contador (tabela notas + conta contador@consultorio-livia.app)

-- Dados completos do DS na ficha da paciente (pedido da equipe em 02/12/2026)
alter table public.pacientes add column if not exists cpf text, add column if not exists cep text, add column if not exists rua text, add column if not exists numero text, add column if not exists complemento text, add column if not exists bairro text, add column if not exists cidade text, add column if not exists uf text, add column if not exists ds jsonb;
alter table public.notas add column if not exists competencia date; -- mês de referência quando falta a data da consulta
alter table public.notas add column if not exists cobrado_em timestamptz, add column if not exists cobrado_por text; -- equipe marcou que cobrou os dados da paciente

-- data de nascimento (cobrada junto com CPF e e-mail; não segura a nota)
alter table pacientes add column if not exists nascimento date;
alter table notas add column if not exists nascimento date;

-- valor fora da tabela já conferido pela equipe (ex.: desconto da Dra.)
alter table notas add column if not exists valor_conferido boolean not null default false;

-- Configuração que só as funções do servidor leem (ex.: link e código da planilha de NF). Sem acesso pelo site.
create table if not exists config_privada (chave text primary key, valor text not null, atualizado_em timestamptz not null default now());
alter table config_privada enable row level security;
revoke all on config_privada from anon, authenticated;
-- a função "planilha" usa a service_role: neste projeto ela não recebe permissões automáticas
grant select on config_privada, pacientes to service_role;
grant select, insert, update on notas to service_role;
-- nome como veio da planilha (para não duplicar quando o nome é arrumado no app) e de onde veio (aba · linha)
alter table public.notas add column if not exists nome_planilha text, add column if not exists origem_planilha text;

-- ponto da equipe (migração ponto_equipe): marcações do dia e jornada combinada; só Dra. e equipe
create table if not exists public.ponto (
  id uuid primary key default gen_random_uuid(),
  dia date not null,
  tipo text not null check (tipo in ('entrada','saida_almoco','volta_almoco','saida','folga')),
  hora timestamptz not null default now(),
  ajustado boolean not null default false,
  obs text,
  criado_em timestamptz not null default now(),
  criado_por text default (auth.jwt() ->> 'email'),
  unique (dia, tipo)
);
create index if not exists ponto_dia_idx on public.ponto (dia);
create table if not exists public.ponto_config (
  id uuid primary key default gen_random_uuid(),
  minutos jsonb not null default '{"1":480,"2":480,"3":480,"4":480,"5":480}'::jsonb,
  criado_em timestamptz not null default now(),
  criado_por text default (auth.jwt() ->> 'email')
);
do $$ declare t text; begin
  foreach t in array array['ponto','ponto_config'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists equipe_%I on public.%I', t, t);
    execute format('create policy equipe_%I on public.%I for all to authenticated
      using ((select auth.jwt() ->> ''email'') in (''livia@consultorio-livia.app'',''equipe@consultorio-livia.app''))
      with check ((select auth.jwt() ->> ''email'') in (''livia@consultorio-livia.app'',''equipe@consultorio-livia.app''))', t, t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- cadastros juntados (mescla): finais de celular que a importação deve tratar como esta paciente
alter table public.pacientes add column if not exists mesclados text[];
alter table public.tarefas add column if not exists valor_pago numeric; -- quanto a paciente já pagou na análise (220/250): a mensagem de complemento usa a diferença

-- motivo da nova consulta: "2meses" (padrão) ou "manutencao" (paciente em manutenção com lâmina alterada)
alter table public.tarefas add column if not exists motivo_consulta text;

-- PDFs da Dra. (orientações, cuidados): bucket privado "materiais", só livia/equipe com login
-- (ver migração storage_materiais_privado)
-- planilha_leitura: última leitura da planilha de NF (só a função "planilha" grava/lê; sem acesso pelo site)
-- create table planilha_leitura (id int primary key default 1, dados jsonb not null, lida_em timestamptz not null default now()); RLS ligado, só service_role.
