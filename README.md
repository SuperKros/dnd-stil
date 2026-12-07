# Ігровий стіл (етап 1)

Безкоштовний онлайн-стіл для D&D: кімнати за посиланням, карта, сітка, токени, кубики й чат у реальному часі (ПК і телефон).

- `src/worker.js`: Cloudflare Worker + Durable Object `Room` (одна гра = один об'єкт; SQLite: стан, чат, зображення).
- `src/dice.js`: кидки (2d6+3, 4d6kh3, 2d20kl1, d%).
- `public/`: клієнт (vanilla JS, canvas).

Локально: `npm i && npx wrangler dev`. Деплой: `CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npx wrangler deploy`.
