# Wallet layer (Bitget Wallet skill) — binding the mainnet signing path

The runner (`router/bds_runner.js`) can execute the rewritten legs through the Bitget Wallet skill
instead of raw trongrid signing. Two bindings, no key ever committed:

## Social Login Wallet (recommended — the key never leaves Bitget's TEE)

```
# 1. bind the app (Bitget Wallet app → Settings → Bitget Wallet Skill → Enable)
cat > /root/.kimi-code/skills/bitget-wallet-skill/scripts/.social-wallet-secret <<'EOF'
{"appid": "bgw_…", "appsecret": "…"}
EOF
# 2. wallet identity + tron address
python3 /root/.kimi-code/skills/bitget-wallet-skill/scripts/social-wallet.py profile
python3 /root/.kimi-code/skills/bitget-wallet-skill/scripts/social-wallet.py core batchGetAddressAndPubkey '{"chain":"tron"}'
# 3. run the wallet mode
WALLET_MODE=social WALLET_ID=<walletId> WALLET_FROM=<tron base58> \
  node router/bds_runner.js            # dry legs + the wallet transfer per leg
```

## Mnemonic wallet (self-custody)

Derive the TRON key at `m/44'/195'/0'/0/0` (see `docs/wallet-signing.md`), write it to a `mktemp`
file and pass the path:

```
WALLET_MODE=mnemonic WALLET_KEY_FILE=/tmp/.pk_tron WALLET_FROM=<tron base58> \
  node router/bds_runner.js
```

## Oracle

Every cycle ends with the independent balance check through the wallet API:

```
python3 -m bgw.cli --json balance tron <DEST> --contract "" --contract TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t
```

## Notes

- The wallet's TRON account must itself be an authorised caller of the mainnet router (set by the
  router owner via `0x43733f0c`) or hold USDT to transfer — this layer replaces signing/broadcast,
  not the router's authorisation. With `MAINNET_KEY` (the owner's key) the runner instead runs its
  authorize-then-route path and no wallet binding is needed.
- TRON one-shot transfers are in the Social Login Wallet path
  (`social_transfer_make_sign_send.py`, auto-detects Tron); the mnemonic one-shot covers EVM/Solana.
- `.social-wallet-secret` is gitignored; never commit it.
