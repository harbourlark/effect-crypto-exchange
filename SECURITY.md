# Security Policy

## Scope

`effect-crypto-exchange` uses read-only public market data and public Hyperliquid wallet queries by default, with zero API keys or private keys required.

## Best practices when extending for private endpoints

If you fork or extend this project to place orders or read private balances:

1. Store exchange API keys and signing secrets only in server-side environment variables or a secrets manager. Never commit secrets to git or expose them to browser bundles.
2. Apply strict IP whitelists to every exchange API key.
3. Grant only the minimum permissions required for your workload (for example read-only or spot/perp trading without withdrawal permissions).
4. On Hyperliquid, generate and approve a dedicated API/agent wallet rather than using your main wallet private key on a server.

## Reporting a vulnerability

Please open a private security advisory on GitHub or report the issue through [GitHub Issues](https://github.com/harbourlark/effect-crypto-exchange/issues) without posting live credentials or sensitive payloads.
