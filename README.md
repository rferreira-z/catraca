# Catraca

MVP de venda de ingressos para eventos pequenos, construído em modo agente (SDD + harness + avaliação independente).

> README em construção — será completado ao final das waves.

## API de parceiros

- Endereço: `$API` = `http://localhost:3333` (rotas sob `/api/partner`).
- Chave de parceiro (cabeçalho `X-Api-Key`): `catraca-parceiro-dev-123` — padrão, sem nenhuma configuração extra
  (pode ser trocada com a variável `PARTNER_API_KEY`).

```bash
curl -s -H "X-Api-Key: catraca-parceiro-dev-123" http://localhost:3333/api/partner/events
```
