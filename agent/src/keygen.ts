// Generates a throwaway Hedera TESTNET ECDSA operator key. Writes it to ../.env (gitignored). Never use for real funds.
import { PrivateKey } from "@hashgraph/sdk";
import { existsSync, writeFileSync } from "node:fs";
const envPath = new URL("../../.env", import.meta.url);
if (existsSync(envPath)) { console.log(".env already exists; refusing to overwrite"); process.exit(1); }
const k = PrivateKey.generateECDSA();
writeFileSync(envPath, `HEDERA_NETWORK=testnet\nOPERATOR_KEY=${k.toStringRaw()}\nOPERATOR_EVM_ADDRESS=0x${k.publicKey.toEvmAddress()}\n`, { mode: 0o600 });
console.log(`EVM address: 0x${k.publicKey.toEvmAddress()}`);
