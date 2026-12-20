import { ExplorerProvider, Network } from '@xchainjs/xchain-client'
import { Asset, AssetType } from '@xchainjs/xchain-util'
import { UtxoOnlineDataProviders } from '@xchainjs/xchain-utxo-providers'
import { MAX_DATA_CARRIER_SIZE } from 'dcr-ts'

import { DcrdataProvider } from './dcrdata-provider'

export const DCR_DECIMAL = 8

export const DEFAULT_FEE_RATE = 10 // 10 atoms/byte (0.0001 DCR/kB)
export const MIN_TX_FEE = 1000
export const CHANGE_DUST_THRESHOLD = 6030 // standard P2PKH dust threshold at 10 atoms/byte
export const PROTOCOL_DUST_THRESHOLD = 10000 // 0.0001 DCR Maya/THORChain dust threshold

export const LOWER_FEE_BOUND = 10
export const UPPER_FEE_BOUND = 10000

export const MAX_OP_RETURN_BYTES = MAX_DATA_CARRIER_SIZE // 256 bytes

export const DCRChain = 'DCR' as const

export const AssetDCR: Asset = { chain: DCRChain, symbol: 'DCR', ticker: 'DCR', type: AssetType.NATIVE }

const DCR_MAINNET_EXPLORER = new ExplorerProvider(
  'https://data.dcr.pw/',
  'https://data.dcr.pw/address/%%ADDRESS%%',
  'https://data.dcr.pw/tx/%%TX_ID%%',
)

const DCR_TESTNET_EXPLORER = new ExplorerProvider(
  'https://testnet.data.dcr.pw/',
  'https://testnet.data.dcr.pw/address/%%ADDRESS%%',
  'https://testnet.data.dcr.pw/tx/%%TX_ID%%',
)

export const dcrExplorerProviders = {
  [Network.Testnet]: DCR_TESTNET_EXPLORER,
  [Network.Stagenet]: DCR_MAINNET_EXPLORER,
  [Network.Mainnet]: DCR_MAINNET_EXPLORER,
}

const mainnetDataDcrPw = new DcrdataProvider('https://data.dcr.pw', AssetDCR, DCR_DECIMAL)
const testnetDataDcrPw = new DcrdataProvider('https://testnet.data.dcr.pw', AssetDCR, DCR_DECIMAL)

export const DataDcrPwProviders: UtxoOnlineDataProviders = {
  [Network.Testnet]: testnetDataDcrPw,
  [Network.Stagenet]: mainnetDataDcrPw,
  [Network.Mainnet]: mainnetDataDcrPw,
}

const mainnetDcrdataOrg = new DcrdataProvider('https://dcrdata.org', AssetDCR, DCR_DECIMAL)
const testnetDcrdataOrg = new DcrdataProvider('https://testnet.dcrdata.org', AssetDCR, DCR_DECIMAL)

export const DcrdataOrgProviders: UtxoOnlineDataProviders = {
  [Network.Testnet]: testnetDcrdataOrg,
  [Network.Stagenet]: mainnetDcrdataOrg,
  [Network.Mainnet]: mainnetDcrdataOrg,
}

/** Primary `data.dcr.pw` with automatic round-robin failover to `dcrdata.org`. */
export const dcrDataProviders: UtxoOnlineDataProviders[] = [DataDcrPwProviders, DcrdataOrgProviders]
