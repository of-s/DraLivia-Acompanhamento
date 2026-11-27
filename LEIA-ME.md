# Acompanhamento de Pacientes · Dra. Lívia

Sistema web para a equipe e a Dra. Lívia acompanharem as pacientes, com os dados importados do sistema DS.

## O que ele controla

| Aba | Para que serve | Prazo |
|---|---|---|
| 🗓️ Hoje | Painel com tudo que está atrasado ou vence nas próximas 24h | |
| 💬 Feedback 72h | Pacientes que precisam receber feedback | 72h depois do atendimento |
| ❓ Dúvidas | Equipe lança a dúvida, a Dra. responde, a equipe repassa | 48h |
| 📅 Acompanhamento | Agendar consulta depois que a paciente recebe a lâmina | 7 dias |
| 🔬 Pacotes | Quantos pacotes comprou, quantas lâminas já foram, saldo | |
| 👤 Pacientes | Busca por nome, CPF ou telefone e ficha completa | |
| ⬆️ Importar | Envia a planilha exportada do DS | |

Os prazos são ajustados em `config.js`.

## Fluxo da lâmina (automático)
1. 🔬 Lança o **pacote** (ex.: comprou 3 pacotes → 3 lâminas de saldo)
2. 📦 Registra o **envio da lâmina** → desconta 1 do saldo
3. ✅ Marca **"Recebida"** → o sistema cria sozinho o acompanhamento "agendar consulta" com prazo de 7 dias
4. 📅 **Agendar consulta** → **Consulta realizada**

## Em uso agora: página do Claude (artefato) ✅
Link: https://claude.ai/artifact/8vympFBKKhf1vvzcb1qvDa

- Os dados ficam no banco compartilhado da própria página: o que uma pessoa lança, as outras veem na hora.
- Cada pessoa entra com a **própria conta Claude**. Não tem senha separada.
- Para dar acesso: **Compartilhar** → adicionar a pessoa como **Colaborador** (ou Editor).
- Quem tiver só permissão de **Ver** ou **Comentar** não enxerga nenhum dado de paciente (regra do banco).
- Nunca crie link público para esta página.
- Limite: 25.000 registros (o cadastro do DS usa só 16).

Para trocar depois pelo Supabase, siga a instalação abaixo: com `config.js` preenchido, o sistema passa a usar o Supabase.

## Supabase (site próprio) · status
| Passo | Situação |
|---|---|
| Projeto `consultorio-livia` (São Paulo) | ✅ criado |
| Tabelas e regras de segurança | ✅ aplicadas (sem alertas de segurança) |
| `config.js` com endereço e chave pública | ✅ preenchido |
| Desligar cadastro público (*Authentication → Sign In / Providers → Allow new users to sign up*) | ⏳ **obrigatório**, você faz no painel |
| Acessos **Dra. Lívia** e **Equipe** (senha combinada com a equipe) | ✅ criados |
| Publicar o site (Netlify) | ⏳ |
| Levar os dados do link do Claude para o Supabase | ⏳ na hora da troca |

**Entrada no site próprio:** toca em *Dra. Lívia* ou *Equipe*, digita a senha e fica conectado por 10 dias naquele aparelho. Quem entra como Dra. Lívia já vê a visão dela.

Dentro do Claude (link do artefato) o app continua usando o banco da própria página. Fora do Claude (site próprio) ele usa o Supabase.

## Instalação (uma vez só, ~15 min)

### 1. Criar o banco no Supabase
- [ ] Entrar em supabase.com e criar uma conta (pode ser com o Google do consultório)
- [ ] **New project** · nome `consultorio-livia` · região **South America (São Paulo)** · anotar a senha do banco
- [ ] Menu **SQL Editor** → **New query** → colar todo o arquivo `supabase/schema.sql` → **Run**

### 2. Fechar o cadastro público
- [ ] **Authentication** → **Sign In / Providers** → desligar **Allow new users to sign up**
  (assim só entra quem você criar)

### 3. Criar o login de cada pessoa
- [ ] **Authentication** → **Users** → **Add user** → **Create new user**
- [ ] E-mail e senha de cada uma (Dra. Lívia, você, secretárias) · marcar **Auto Confirm User**

### 4. Ligar o site ao banco
- [ ] **Project Settings** → **API** → copiar **Project URL** e a chave **anon public**
- [ ] Colar em `config.js` (`supabaseUrl` e `supabaseAnonKey`)
- ⚠️ Nunca colar a chave **service_role** no site

### 5. Publicar
- O ideal é um site próprio no Netlify só para o consultório (arrastar a pasta `consultorio-livia` em app.netlify.com/drop)
- Se publicar este repositório inteiro, o sistema fica em `/consultorio-livia/` do site do Studio

### 6. Importar as pacientes
- [ ] No DS: exportar a lista de pacientes (o arquivo `pacientes.xls`)
- [ ] No sistema: aba **Importar** → escolher o arquivo → conferir → **Importar**
- Pode importar de novo sempre que quiser: quem já existe é atualizado, não duplica

## Como a importação reconhece as pacientes
- **Com CPF:** pelo CPF
- **Sem CPF** (cerca de 70% do cadastro do DS): pelo nome completo + final do celular
- Linhas repetidas no arquivo são juntadas
- Só entram nome, CPF, celular e e-mail. Endereço, nascimento etc. ficam no DS.

## Segurança e LGPD 🔒
- Sem login ninguém vê nada (regras RLS no banco)
- Cada alteração em tarefa grava quem fez e quando
- **Nunca** salvar a planilha do DS neste repositório (o `.gitignore` já bloqueia `.xls`, `.xlsx` e `.csv`)

## Modo demonstração
Com `config.js` vazio, o sistema abre com pacientes de exemplo salvas só no navegador. Serve para testar e treinar a equipe.

## Arquivos
| Arquivo | O que é |
|---|---|
| `index.html` · `style.css` · `app.js` | O sistema |
| `config.js` | Chaves do Supabase e prazos |
| `supabase/schema.sql` | Criação do banco e das regras de acesso |
| `vendor/` | Bibliotecas (Supabase e leitor de Excel) embutidas |
