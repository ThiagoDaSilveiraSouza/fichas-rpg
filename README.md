# Fichas RPG — app local (bloco 2, NÃO publicado)

Testar agora, sem conta e sem tocar em nada real:
`python3 -m http.server 8000` nesta pasta → abrir `http://localhost:8000/?demo=1`
(criar/listar ficha e jogo, dados só no navegador).

Pronto: gate antes da interface, login Google GIS (padrão CRM da Loja), escopos
mínimos `drive.file`+`spreadsheets`, criar/listar ficha e jogo na conta do usuário,
função de compartilhar pronta p/ o bloco de convites.

Falta p/ uso real: Client ID próprio das fichas (criar no Google Cloud com
aprovação do Thiago) em `config.js`, publicar no GitHub Pages, bloco 4
(convidar/remover/vincular ficha), ficha completa com cálculos, migração.
