# Reservas vindas do site do hotel

As reservas feitas no site do hotel (ex.: `hotel.com.br`) podem entrar sozinhas no sistema,
com a origem **Site**.

## O que precisa

- O sistema acessível pela internet (instalação na nuvem, ou endereço público).
- Um site que consiga **avisar outro sistema** quando alguém reserva. O nome disso costuma ser *webhook*.
  Existe no Elementor, WPForms, Contact Form 7 (com extensão), WooCommerce, Wix e na maioria dos sites próprios.

## Passo a passo

1. *Configurações → Site do hotel → Ligar o site*. Copie a chave (aparece uma vez só).
2. No site, crie um webhook com o método **POST** para `https://SEU-SISTEMA/api/integracoes/site`.
3. Passe a chave no cabeçalho `Authorization: Bearer CHAVE`. Se o site não deixa usar cabeçalho,
   ponha no fim do endereço: `?chave=CHAVE`. Prefira o cabeçalho: endereços costumam ficar em registros (logs).
4. Faça uma reserva de teste e confira em *Últimas recebidas do site*.

**Nunca** ponha a chave na página que o visitante abre: só na parte interna do site.

## Campos

Aceita JSON ou formulário. Os nomes podem ser em português ou inglês.

| Campo | Obrigatório | Exemplos de nome |
|---|---|---|
| Nome | sim | `nome`, `nome completo`, `name`, `your-name` |
| Entrada | sim | `entrada`, `check-in`, `data_entrada` |
| Saída | sim | `saida`, `check-out`, `data_saida` |
| Tipo de quarto | sim, se o hotel tem mais de um | `quarto`, `tipo de quarto`, `room type` |
| E-mail, telefone | não | `email`, `telefone`, `whatsapp` |
| Adultos, crianças | não | `adultos`, `criancas` |
| Valor total | não | `valor total`, `total` (sem valor: menor tarifa do tipo) |
| Código | não | `codigo` (o número da reserva no site) |
| Situação | não | `status` = `cancelada` cancela a reserva de mesmo código |

Datas: `2026-12-20` ou `20/12/2026`. O valor total enviado é tratado como preço final (ISS incluso).

Para **alterar ou cancelar** pelo site, mande sempre o `codigo`.

## Exemplo

```bash
curl -X POST https://SEU-SISTEMA/api/integracoes/site \
  -H "Authorization: Bearer CHAVE" -H "Content-Type: application/json" \
  -d '{"codigo":"W-1001","nome":"Ana Lima","email":"ana@exemplo.com","entrada":"2026-12-20","saida":"2026-12-23","tipo de quarto":"Standard Casal","adultos":2,"valor total":"900,00"}'
```

Resposta: `{"ok":true,"action":"criar","number":123,...}`. Erro (sem vaga, tipo não reconhecido):
`409` com o motivo em `reason`, e a tentativa aparece na tela de Configurações.

O site também pode consultar vagas com a mesma chave:
`GET /api/integracoes/disponibilidade?de=2026-12-20&ate=2026-12-23`.

## Reservas que já existem no site

Exporte do painel do site em CSV e use *Reservas → Importar do portal → Site do hotel*.

## Site sem webhook

Use a importação por CSV, ou peça a quem cuida do site para mandar o exemplo acima quando uma reserva é feita.
