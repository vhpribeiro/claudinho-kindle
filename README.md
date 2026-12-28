# Claudinho no Kindle, sem jailbreak

![Prévia do painel, com números e manchetes de exemplo](docs/screenshots/claudinho.png)

Transforma um Kindle num painel de parede para o [Claude Code](https://claude.com/claude-code): mostra quanto você já
usou do plano (janela de 5 horas e semana), se o Claude está trabalhando ou esperando por você, o clima e as manchetes do dia.
Funciona no navegador do Kindle, sem jailbreak.

> Projeto pessoal de fã, sem ligação com a Anthropic. "Claude" é marca da Anthropic.

## O que você precisa

- Claude Code instalado e um plano Pro ou Max (as porcentagens de uso vêm dele).
- [Bun](https://bun.sh) no computador onde você usa o Claude Code. Testado no macOS.
- Um Kindle com navegador (Paperwhite, Oasis, Scribe e afins).
- Para a versão na nuvem: uma conta grátis na Cloudflare e o Node 22.19 ou mais novo.

## Instalação

1. Clone este repositório e instale o [Bun](https://bun.sh).
2. Troque a cidade em `claudinho.config.json`. Ele vem com Campo Grande (MS) e as manchetes do G1 como exemplo:
   ajuste nome, latitude, longitude, fuso (`America/Sao_Paulo`, por exemplo) e, se quiser, o RSS e o nome da fonte.
3. Nesta pasta, rode `bun scripts/claudinho-setup.ts`. Ele altera o `settings.json` do Claude Code,
   faz um backup antes e mantém os hooks e a statusline que você já tinha.
4. Rode `bun server.ts` e deixe aberto.
5. No navegador do Kindle, no mesmo Wi-Fi, abra o endereço que aparece em `Chef:`, `http://<ip>:3456/claudinho`.

Se não abrir, veja se o firewall do computador libera a porta 3456.
Para a tela não apagar, ligue o Kindle no computador pelo cabo USB, crie um arquivo vazio chamado `TESTD_PREVENT_SCREENSAVER`
na raiz dele (no Mac: `touch /Volumes/Kindle/TESTD_PREVENT_SCREENSAVER`), ejete e reinicie o Kindle. Usado em um Kindle de
8ª geração com firmware 5.15.1; em outros modelos pode não funcionar. Para desfazer, apague o arquivo e reinicie.
Para desligar: `bun scripts/claudinho-setup.ts remover`. Não mova a pasta sem rodar o setup de novo.
Qualquer aparelho na sua rede consegue ver o painel.

## Na nuvem, sem depender do Mac ligado

Publica o painel no Cloudflare Workers. O computador só envia o uso enquanto você trabalha nele;
com ele desligado, o painel mostra a última leitura. O setup do passo 3 continua necessário.

1. Crie uma conta grátis em <https://dash.cloudflare.com/sign-up>.
2. Tenha o Node 22.19 ou mais novo (`brew install node`).
3. Rode `bun scripts/claudinho-nuvem.ts`. Na primeira vez ele abre o navegador para entrar na conta
   e pode pedir um nome para o seu endereço `workers.dev`.
4. Abra no Kindle o endereço que aparece no final.

Depois de mudar algo (cidade, visual), rode o mesmo comando: o endereço continua igual.

- **Privacidade:** o endereço contém uma chave secreta; quem tiver ele vê o painel. Só vão para a nuvem as
  porcentagens de uso, a hora em que zeram e o estado (trabalhando, esperando, pronto), nunca arquivos ou comandos.
- **Chaves:** ficam em `.data/nuvem.json`, fora do git. Para trocar as duas, apague esse arquivo e publique de novo.
- **Parar de enviar:** apague `.data/nuvem.json`. **Tirar do ar:** `cd nuvem && npx wrangler delete`.

## Uso pelo app do Claude

As porcentagens vêm da linha de rodapé do Claude Code no Terminal. Quando uma sessão **local** do app termina uma resposta
e a última leitura tem mais de 15 minutos, o Mac manda uma mensagem mínima ao Claude (Haiku) em segundo plano só para ler
os limites. Isso gasta um pouquinho do plano. Sessões na nuvem não disparam a leitura, mas o gasto delas entra no total.

- Ler agora: `bun scripts/claudinho-uso.ts`. O resultado da última leitura fica em `.data/uso.log`.
- Desligar: apague o bloco do `Stop` em `scripts/claudinho-hook.ts`.

## Créditos e licença

- Base: [claudecode-ink-hud](https://github.com/DangJin/claudecode-ink-hud), de DangJin (MIT). README original em `README-ink-hud.md`.
- Mascote: [kindle-claude](https://github.com/guithepc/kindle-claude), de Guilherme Pessoa (MIT, ver `claudinho-LICENSE.txt`).
- Detalhes em [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

O resto do código está sob a licença MIT, em [`LICENSE`](LICENSE).
