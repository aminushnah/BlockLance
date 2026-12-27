# Blocklance

MongoDB · Express · React · Node, with Tailwind CSS v4 and Solidity (Hardhat).

## Structure
```
blocklance/
├─ package.json  docker-compose.yml  .gitignore
├─ contracts/    EscrowContract.sol, PaymentLedger.sol, deploy script, tests
├─ server/src/   index, config, models, http, storage, realtime, chain, indexer, routes/
└─ client/       public/brand (logo kit), src/{lib, context, components, pages}
```

## Prerequisites
Node 20+ (tested on 22), Docker (for MongoDB and MinIO), MetaMask.

## Run locally
```bash
npm install
docker compose up -d
npm test                      # contract tests
npm run test:e2e              # full journey: API, chain, MongoDB and storage
npm run node                  # terminal 1: local chain on :8545
npm run deploy:local          # terminal 2: prints the contract addresses
cp server/.env.example server/.env
cp client/.env.example client/.env
```
Edit `server/.env`:
- three secrets (the command is in the file)
- `RPC_URL=http://127.0.0.1:8545`, `CHAIN_ID=31337`, `CONFIRMATIONS=1`
- `ESCROW_ADDRESS`, `LEDGER_ADDRESS`, `START_BLOCK` from the deploy output

```bash
npm run dev:server            # terminal 2: API on :4000
npm run dev:client            # terminal 3: http://localhost:5173
```
In MetaMask add a network (RPC http://127.0.0.1:8545, chain ID 31337) and import test keys printed by `npm run node`.
Never send real funds to those keys. Use one wallet per Blocklance account.

## Deploy to Sepolia
```bash
cp contracts/.env.example contracts/.env   # RPC URL, a funded test deployer key, Etherscan key
npm run deploy:sepolia                     # deploys and verifies
```
Then set the printed addresses in `server/.env` with `CHAIN_ID=11155111`, `CONFIRMATIONS=2`.
The client reads chain and contract settings from the API.

## Deploy the app to a server
Needs a Linux server with Docker, a domain whose DNS points at it, ports 80 and 443 open, a private S3 or R2 bucket,
an SMTP account and an RPC URL. Deploy the contracts first (above).
```bash
cp .env.production.example .env.production   # fill in every value
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```
Caddy gets the HTTPS certificate and serves the app and API from one domain. MongoDB is not reachable from outside.
The API refuses to start with plain-HTTP URLs, the example storage password, no SMTP server, or the local chain.
Run one `api` container only: the blockchain indexer and live updates are not built for several.

- **Monitoring:** point an uptime checker at `https://<domain>/api/health`. It returns 503 if the database is down; alert on `"blockchain": false` too.
- **Backup** (run daily from cron, and copy the file off the server):
  ```bash
  mkdir -p backups
  docker compose -f docker-compose.prod.yml --env-file .env.production exec -T mongo sh -c \
    'mongodump --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --db blocklance --authenticationDatabase admin --archive --gzip' \
    > backups/$(date +%F).gz
  ```
- **Restore:** the same command with `mongorestore --drop` in place of `mongodump`, without `--db blocklance`, and `< backups/<file>.gz` in place of the last line. It replaces current data.

## Recreating the scaffold from scratch
```bash
mkdir blocklance && cd blocklance && npm init -y
npm create vite@latest client -- --template react-ts
cd client && npm i tailwindcss @tailwindcss/vite react-router-dom ethers recharts lucide-react socket.io-client && cd ..
mkdir server && cd server && npm init -y
npm i express mongoose socket.io ethers bcrypt jsonwebtoken zod helmet cors cookie-parser multer express-rate-limit dotenv @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
npm i -D typescript tsx @types/node @types/express && cd ..
mkdir contracts && cd contracts && npm init -y
npm i -D hardhat@^2.22 @nomicfoundation/hardhat-toolbox@^5 @openzeppelin/contracts
```

## Design decisions that differ from the spec
- **30-day file links.** S3 and R2 signed URLs last at most 7 days, so the 30-day link is an app-signed token that redirects to a 5-minute S3 URL.
- **Text colours.** `#3B82B8` and `#93C5FD` fail 4.5:1 as text on light surfaces; light mode uses darker shades for text.
- **Dispute voting.** The first three eligible arbiters to vote form the panel. Two matching votes decide; three different votes split the funds 50/50.
- **30-day limit.** A contract cannot act by itself, so the server sends `settleExpired()` from the `KEEPER_PRIVATE_KEY` wallet. Anyone else can call it too, including from the dispute page.
- **Arbiter eligibility.** Not a party, opted in before the dispute was raised, and `MIN_COMPLETED` finished contracts.

## Fix before mainnet
- **Colluding wallets.** Someone who opts in two extra wallets before a dispute can still win the vote. `MIN_COMPLETED` only makes this costlier; choosing arbiters at random would be stronger.
- Get an independent contract audit.
- Use managed MongoDB and storage, HTTPS with `NODE_ENV=production`, and a paid RPC provider.
- With `SameSite=Strict` cookies, serve the client and API from the same site (for example `app.` and `api.` subdomains).
