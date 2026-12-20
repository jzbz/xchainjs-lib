# `@xchainjs/xchain-decred`

Decred (`DCR`) chain client for XChainJS, built on [`dcr-ts`](https://www.npmjs.com/package/dcr-ts) for byte-exact BLAKE-256 address encoding, SLIP-0044 (`m/44'/42'/0'/0/`) HD derivation, Decred v1 prefix/witness transaction serialization, `OP_RETURN` memos (up to Decred's 256-byte standard `MaxDataCarrierSizeV0`), and low-S ECDSA signing.

## Default Data & Explorer Providers

- **Primary**: `https://data.dcr.pw` (`https://testnet.data.dcr.pw` on testnet)
- **Fallback**: `https://dcrdata.org` (`https://testnet.dcrdata.org` on testnet)

Both expose BitPay Insight-compatible `/insight/api/*` endpoints and fail over automatically via XChainJS round-robin providers.
