# Runbook: backup diário do schema `employee_routes`

O workflow `.github/workflows/backup.yml` roda todo dia às 03:17 (horário de Brasília) e também pode ser disparado à mão (aba **Actions → Backup → Run workflow**).

O que ele faz:

1. `pg_dump` **só** do schema `employee_routes`. O schema `public` pertence a outro app e nunca entra no backup; o script aborta se encontrar algo de `public` no dump.
2. Criptografa o dump com GPG (AES-256) usando `BACKUP_PASSPHRASE`.
3. Restaura o backup num Postgres 17 descartável dentro do próprio job e confere as 5 tabelas. Um backup que não restaura não é backup.
4. Guarda o arquivo `.dump.gpg` e o `.sha256` como artefato do GitHub por **30 dias**.

## 1. Criar os 3 segredos (uma vez, no computador)

No GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Use exatamente estes nomes.

| Nome do segredo | De onde tirar o valor |
|---|---|
| `BACKUP_DATABASE_URL` | `postgresql://employee_routes.befidvsoaofocqugxkcz:SENHA@aws-1-ca-central-1.pooler.supabase.com:5432/postgres`. Troque `SENHA` pela mesma senha que está no `DATABASE_URL` da Vercel (é a senha do papel `employee_routes`, não a do `postgres`). A porta é **5432** (session pooler), não 6543: o `pg_dump` precisa de uma sessão. Não acrescente `?sslmode=...`. |
| `DATABASE_CA_CERT` | O mesmo valor do `DATABASE_CA_CERT` da Vercel. Se não tiver à mão: Supabase → Project Settings → Database → **SSL Configuration → Download certificate**, abra o `.crt` num editor de texto e cole o conteúdo inteiro, de `-----BEGIN CERTIFICATE-----` até `-----END CERTIFICATE-----`. |
| `BACKUP_PASSPHRASE` | Uma senha nova, com 32 caracteres ou mais, gerada pelo seu gerenciador de senhas. **Guarde-a no gerenciador**: sem ela nenhum backup pode ser aberto, e o GitHub não deixa ler o segredo depois. |

Depois de criar os três: **Actions → Backup → Run workflow**. O job deve terminar verde e mostrar `BACKUP_OK` e `RESTORE_OK` no log.

## 2. Restaurar um backup (incidente)

1. Baixe o artefato em **Actions → Backup → (execução do dia) → Artifacts** e descompacte o zip.
2. Teste primeiro num banco descartável (nunca direto na Supabase):

   ```bash
   BACKUP_PASSPHRASE='...' \
   RESTORE_DATABASE_URL='postgresql://postgres:postgres@localhost:5432/teste' \
   scripts/backup/restore-check.sh employee_routes-AAAAMMDDTHHMMSSZ.dump.gpg
   ```

   O script se recusa a restaurar em qualquer URL `supabase.com`, de propósito.
3. Para restaurar em produção, faça a mão e com calma, como o papel `employee_routes` (session pooler, porta 5432):

   ```bash
   sha256sum -c employee_routes-*.dump.gpg.sha256
   gpg --decrypt employee_routes-*.dump.gpg > restore.dump
   pg_restore --list restore.dump | grep -c ' public ' # tem que dar 0
   pg_restore --dbname="$BACKUP_DATABASE_URL" --schema=employee_routes \
     --no-owner --no-privileges --clean --if-exists --single-transaction restore.dump
   shred -u restore.dump
   ```

   `--clean` apaga e recria as tabelas de `employee_routes`; `--schema=employee_routes` garante que nada fora dele é tocado.

## 3. Limites conhecidos

- Retenção de 30 dias, no próprio GitHub. Repositório privado gasta cota de armazenamento de artefatos; cada backup tem poucos KB.
- Quem tem acesso de escrita ao repositório consegue baixar os artefatos, mas não consegue abri-los sem a `BACKUP_PASSPHRASE`.
- O GitHub pode atrasar crons agendados e os desativa após 60 dias sem atividade no repositório; o e-mail de falha do Actions avisa quando um backup quebra.
