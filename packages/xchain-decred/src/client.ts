import { AssetInfo, FeeRate, Network, checkFeeBounds } from '@xchainjs/xchain-client'
import { Address } from '@xchainjs/xchain-util'
import {
  Client as UTXOClient,
  PreparedTx,
  TxParams,
  UTXO,
  UtxoClientParams,
  UtxoError,
  UtxoSelectionPreferences,
  UtxoTransactionValidator,
} from '@xchainjs/xchain-utxo'

import {
  AssetDCR,
  DCRChain,
  DCR_DECIMAL,
  LOWER_FEE_BOUND,
  UPPER_FEE_BOUND,
  dcrDataProviders,
  dcrExplorerProviders,
} from './const'
import * as Utils from './utils'

export const defaultDCRParams: UtxoClientParams = {
  network: Network.Mainnet,
  phrase: '',
  explorerProviders: dcrExplorerProviders,
  dataProviders: dcrDataProviders,
  rootDerivationPaths: {
    [Network.Mainnet]: `m/44'/42'/0'/0/`,
    [Network.Stagenet]: `m/44'/42'/0'/0/`,
    [Network.Testnet]: `m/44'/1'/0'/0/`,
  },
  feeBounds: {
    lower: LOWER_FEE_BOUND,
    upper: UPPER_FEE_BOUND,
  },
}

abstract class Client extends UTXOClient {
  constructor(params: UtxoClientParams = { ...defaultDCRParams }) {
    super(DCRChain, {
      network: params.network,
      rootDerivationPaths: params.rootDerivationPaths,
      phrase: params.phrase,
      feeBounds: params.feeBounds,
      explorerProviders: params.explorerProviders,
      dataProviders: params.dataProviders,
    })
  }

  getAssetInfo(): AssetInfo {
    return {
      asset: AssetDCR,
      decimal: DCR_DECIMAL,
    }
  }

  validateAddress(address: string): boolean {
    return Utils.validateAddress(address, this.network)
  }

  protected compileMemo(memo: string): Buffer {
    return Utils.compileMemo(memo)
  }

  protected getFeeFromUtxos(inputs: UTXO[], feeRate: FeeRate, data: Buffer | null = null): number {
    const inputCount = Math.max(inputs.length, 1)
    return Utils.calculateFee(inputCount, 2, feeRate, data ? data.length : 0)
  }

  async prepareTx({
    sender,
    memo,
    amount,
    recipient,
    feeRate,
    spendPendingUTXO = true,
    selectedUtxos,
  }: TxParams & {
    sender: Address
    feeRate: FeeRate
    spendPendingUTXO?: boolean
    selectedUtxos?: UTXO[]
  }): Promise<PreparedTx> {
    checkFeeBounds(this.feeBounds, feeRate)

    let utxos: UTXO[]
    if (selectedUtxos && selectedUtxos.length > 0) {
      UtxoTransactionValidator.validateUtxoSet(selectedUtxos)
      utxos = selectedUtxos
    } else {
      utxos = await this.scanUTXOs(sender, !spendPendingUTXO)
    }
    if (utxos.length === 0) {
      throw UtxoError.insufficientBalance(amount.amount().toFixed(0), '0', this.chain)
    }

    const built = Utils.buildUnsignedTx({
      utxos,
      sender,
      recipient,
      amount: amount.amount().toNumber(),
      feeRate: Math.ceil(feeRate),
      memo,
      network: this.network,
    })

    return {
      rawUnsignedTx: built.rawUnsignedTx,
      utxos,
      inputs: built.inputs,
    }
  }

  async prepareTxEnhanced({
    sender,
    memo,
    amount,
    recipient,
    feeRate,
    spendPendingUTXO = true,
    selectedUtxos,
  }: TxParams & {
    sender: Address
    feeRate: FeeRate
    spendPendingUTXO?: boolean
    utxoSelectionPreferences?: UtxoSelectionPreferences
    selectedUtxos?: UTXO[]
  }): Promise<PreparedTx> {
    return this.prepareTx({
      sender,
      memo,
      amount,
      recipient,
      feeRate,
      spendPendingUTXO,
      selectedUtxos,
    })
  }

  async prepareMaxTx({
    sender,
    recipient,
    memo,
    feeRate,
    spendPendingUTXO = true,
    selectedUtxos,
  }: {
    sender: Address
    recipient: Address
    memo?: string
    feeRate: FeeRate
    spendPendingUTXO?: boolean
    utxoSelectionPreferences?: UtxoSelectionPreferences
    selectedUtxos?: UTXO[]
  }): Promise<PreparedTx & { maxAmount: number; fee: number }> {
    checkFeeBounds(this.feeBounds, feeRate)

    let utxos: UTXO[]
    if (selectedUtxos && selectedUtxos.length > 0) {
      UtxoTransactionValidator.validateUtxoSet(selectedUtxos)
      utxos = selectedUtxos
    } else {
      utxos = await this.scanUTXOs(sender, !spendPendingUTXO)
    }
    if (utxos.length === 0) {
      throw UtxoError.insufficientBalance('max', '0', this.chain)
    }

    const built = Utils.buildUnsignedTx({
      utxos,
      sender,
      recipient,
      feeRate: Math.ceil(feeRate),
      memo,
      network: this.network,
      spendAll: true,
    })

    return {
      rawUnsignedTx: built.rawUnsignedTx,
      utxos,
      inputs: built.inputs,
      maxAmount: built.amount,
      fee: built.fee,
    }
  }
}

export { Client }
