import { FeeRate, TxHash, checkFeeBounds } from '@xchainjs/xchain-client'
import { getSeed } from '@xchainjs/xchain-crypto'
import { Address } from '@xchainjs/xchain-util'
import { TxParams, UTXO, UtxoClientParams, UtxoTransactionValidator } from '@xchainjs/xchain-utxo'
import { ExtendedKey, P2PKHInputToSign, signP2PKHInputs } from 'dcr-ts'

import { Client, defaultDCRParams } from './client'
import * as Utils from './utils'

class ClientKeystore extends Client {
  constructor(params: UtxoClientParams = { ...defaultDCRParams }) {
    super(params)
  }

  private deriveKey(index = 0): ExtendedKey {
    if (!Number.isInteger(index) || index < 0) {
      throw new Error('index must be greater than or equal to zero')
    }
    if (!this.phrase) {
      throw new Error('Phrase must be provided')
    }
    const seedBuf = getSeed(this.phrase)
    const seedBytes = new Uint8Array(seedBuf.buffer, seedBuf.byteOffset, seedBuf.byteLength)
    const master = ExtendedKey.fromSeed(seedBytes, Utils.dcrNetwork(this.network))
    return master.derivePath(this.getFullDerivationPath(index))
  }

  /**
   * @deprecated Use `getAddressAsync` instead.
   */
  getAddress(index = 0): Address {
    return this.deriveKey(index).address()
  }

  async getAddressAsync(index = 0): Promise<Address> {
    return this.getAddress(index)
  }

  async transfer(
    params: TxParams & { feeRate?: FeeRate; selectedUtxos?: UTXO[]; spendPendingUTXO?: boolean },
  ): Promise<TxHash> {
    const walletIndex = params.walletIndex || 0
    const childKey = this.deriveKey(walletIndex)
    const sender = childKey.address()
    const privateKey = childKey.privateKeyBytes()

    const feeRate = params.feeRate ?? (await this.getFeeRates()).fast
    checkFeeBounds(this.feeBounds, feeRate)

    let utxos: UTXO[]
    if (params.selectedUtxos && params.selectedUtxos.length > 0) {
      UtxoTransactionValidator.validateUtxoSet(params.selectedUtxos)
      utxos = params.selectedUtxos
    } else {
      utxos = await this.scanUTXOs(sender, !(params.spendPendingUTXO ?? true))
    }

    const built = Utils.buildUnsignedTx({
      utxos,
      sender,
      recipient: params.recipient,
      amount: params.amount.amount().toNumber(),
      feeRate: Math.ceil(feeRate),
      memo: params.memo,
      network: this.network,
    })

    const toSign: P2PKHInputToSign[] = built.inputs.map((utxo, idx) => ({
      idx,
      subScript: Utils.resolveUtxoSubScript(utxo, sender, this.network),
      privateKey,
    }))
    signP2PKHInputs(built.tx, toSign)

    const signedHex = Buffer.from(built.tx.serialize()).toString('hex')
    return this.roundRobinBroadcastTx(signedHex)
  }

  async transferMax(params: {
    recipient: Address
    memo?: string
    feeRate?: FeeRate
    walletIndex?: number
    selectedUtxos?: UTXO[]
    spendPendingUTXO?: boolean
  }): Promise<{ hash: TxHash; maxAmount: number; fee: number }> {
    const walletIndex = params.walletIndex || 0
    const childKey = this.deriveKey(walletIndex)
    const sender = childKey.address()
    const privateKey = childKey.privateKeyBytes()

    const feeRate = params.feeRate ?? (await this.getFeeRates()).fast
    checkFeeBounds(this.feeBounds, feeRate)

    let utxos: UTXO[]
    if (params.selectedUtxos && params.selectedUtxos.length > 0) {
      UtxoTransactionValidator.validateUtxoSet(params.selectedUtxos)
      utxos = params.selectedUtxos
    } else {
      utxos = await this.scanUTXOs(sender, !(params.spendPendingUTXO ?? true))
    }

    const built = Utils.buildUnsignedTx({
      utxos,
      sender,
      recipient: params.recipient,
      feeRate: Math.ceil(feeRate),
      memo: params.memo,
      network: this.network,
      spendAll: true,
    })

    const toSign: P2PKHInputToSign[] = built.inputs.map((utxo, idx) => ({
      idx,
      subScript: Utils.resolveUtxoSubScript(utxo, sender, this.network),
      privateKey,
    }))
    signP2PKHInputs(built.tx, toSign)

    const signedHex = Buffer.from(built.tx.serialize()).toString('hex')
    const hash = await this.roundRobinBroadcastTx(signedHex)

    return {
      hash,
      maxAmount: built.amount,
      fee: built.fee,
    }
  }
}

export { ClientKeystore }
