# Programa para Windows

Um instalador só, com tudo dentro: janela, servidor e banco de dados. Não precisa de
navegador, Docker nem internet. Código em `apps/programa`.

## Instalar

1. Abra `SHM-Hotel-Instalador-1.3.0.exe` no computador que vai ficar sempre ligado.
2. O Windows avisa que não conhece o programa (ele não tem assinatura paga). Clique em
   **Mais informações** e em **Executar assim mesmo**.
3. Escolha **Computador principal** e crie a senha do usuário `admin`.
4. Se o Firewall perguntar, permita em **redes privadas**.

Nos outros computadores: mesmo instalador, escolha **Conectar** e digite o endereço que
aparece no principal, no menu **Computador principal → Outros computadores**. No celular,
abra esse endereço no navegador.

## Bom saber

- O principal precisa ficar ligado. Fechar a janela não desliga o sistema: ele fica perto do
  relógio. Para desligar: botão direito no ícone, **Sair e desligar o sistema**.
- Use sempre o mesmo usuário do Windows no principal (os dados são trancados para ele).
- Use numa rede só do hotel, separada do Wi-Fi dos hóspedes: na rede interna a conexão não
  é criptografada.
- Desinstalar não apaga os dados (`C:\ProgramData\SistemaDoHotel`).

## Cópias de segurança

Uma por dia e uma antes de cada atualização; ficam as 14 mais novas. No menu **Computador
principal** dá para fazer na hora, voltar uma cópia e escolher uma segunda pasta (HD externo,
OneDrive). Escolha a segunda pasta: sem ela, se o disco queimar, as cópias vão junto.
A cópia tem dados de hóspedes. Para proteger, use **Computador principal → Senha das cópias de segurança**:
as próximas cópias (`.shm`) só abrem com a senha. Anote a senha fora do computador: sem ela, ninguém
consegue abrir a cópia em outro computador. As cópias antigas (`.zip`) continuam sem senha.

## Gerar o instalador de novo

Na pasta `apps/programa`: `npm install` e `npm run instalador`. Sai em `apps/programa/saida`.
Aumente `version` no `package.json` a cada versão.

## Atualizar sem reinstalar (da versão 1.2.0 em diante)

No menu **Ajuda → Atualizar por arquivo...** escolha o `shm-hotel-X.Y.Z.zip` e clique em
**Atualizar agora**. Não precisa de senha de administrador. Só o computador principal precisa:
os outros recebem as telas dele. **Procurar atualização** faz o mesmo pela internet quando
houver um endereço em `apps/programa/src/fonte.json`.

- Antes de atualizar é feita uma cópia. Se a versão nova não abrir, o programa volta sozinho
  para a anterior, com os dados de antes da troca.
- Só entra atualização assinada com a chave do projeto, e mais nova que a atual.
- O instalador só é necessário de novo se mudar o Electron ou o PostgreSQL (aí aumente também
  `minInstalador` no `package.json`).

Gerar: aumente `version` e rode `npm run atualizacao` em `apps/programa`. Sai em
`saida/atualizacao` (o `.zip` e o `atualizacao.json`, para pôr no mesmo endereço).

**Guarde uma cópia da chave** `%USERPROFILE%\.sistema-do-hotel\chave-atualizacao.pem` em lugar
seguro e nunca a envie a ninguém: sem ela, todos precisam reinstalar; com ela, outra pessoa
poderia criar atualizações falsas.
