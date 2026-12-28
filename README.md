# Claudinho no Kindle, sem jailbreak

![Prévia do painel, com números e manchetes de exemplo](docs/screenshots/claudinho.png)

Base: [claudecode-ink-hud](https://github.com/DangJin/claudecode-ink-hud) (MIT, segundo o README original, em `README-ink-hud.md`).
Mascote: [kindle-claude](https://github.com/guithepc/kindle-claude) (MIT, ver `claudinho-LICENSE.txt`).

1. Instale o [Bun](https://bun.sh) no computador onde você usa o Claude Code.
2. Troque a cidade (e o fuso ou o RSS, se quiser) em `claudinho.config.json`.
3. Nesta pasta, rode `bun scripts/claudinho-setup.ts`. Ele altera o `settings.json` do Claude Code,
   faz um backup antes e mantém os hooks e a statusline que você já tinha.
4. Rode `bun server.ts` e deixe aberto.
5. No navegador do Kindle, no mesmo Wi-Fi, abra o endereço que aparece em `Chef:`, `http://<ip>:3456/claudinho`.

Se não abrir, veja se o firewall do computador libera a porta 3456.
Para a tela não apagar, digite `~ds` na busca do Kindle (nem todo modelo aceita; reiniciar desfaz).
Para desligar: `bun scripts/claudinho-setup.ts remover`. Não mova a pasta sem rodar o setup de novo.
Qualquer aparelho na sua rede consegue ver o painel.
