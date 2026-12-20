import { Network } from '@xchainjs/xchain-client'
import { Address } from '@xchainjs/xchain-util'
import { UTXO, UtxoError } from '@xchainjs/xchain-utxo'
import {
  MAX_DATA_CARRIER_SIZE,
  Network as DcrNetwork,
  Transaction,
  TxTree,
  addressToScript,
  isValidAddress,
  mainnet,
  nullDataScript,
  outPointFromTxid,
  testnet3,
} from 'dcr-ts'

import { CHANGE_DUST_THRESHOLD, MIN_TX_FEE } from './const'

// Decred v1 full-serialized transaction byte size components:
// - Overhead: 4 (version+serType) + 1 (vin varint) + 1 (vout varint) + 4 (lockTime) + 4 (expiry) + 1 (witness varint) = 15 B (+1 margin)
// - P2PKH input: 41 B prefix (32 hash + 4 index + 1 tree + 4 seq) + 124 B witness (8 valueIn + 4 height + 4 idx + 1 len + 107 sigScript) = 165 B
// - P2PKH output: 8 B value + 2 B scriptVersion + 1 B scriptLen + 25 B P2PKH script = 36 B
export const TX_OVERHEAD_BYTES = 16
export const TX_P2PKH_INPUT_BYTES = 165
export const TX_P2PKH_OUTPUT_BYTES = 36

/** Maps an XChainJS `Network` to the corresponding `dcr-ts` network parameters. */
export const dcrNetwork = (network: Network): DcrNetwork => {
  return network === Network.Testnet ? testnet3 : mainnet
}

/** Returns the standard P2PKH address prefix for the given Decred network. */
export const getPrefix = (network: Network): string => {
  return network === Network.Testnet ? 'Ts' : 'Ds'
}

/** Validates a Decred Base58Check address (BLAKE-256r14 checksum + network prefix). */
export const validateAddress = (address: Address, network: Network): boolean => {
  return isValidAddress(address, dcrNetwork(network))
}

/** Encodes a UTF-8 memo string into a canonical Decred v0 `OP_RETURN` pkScript. */
export const compileMemo = (memo: string): Buffer => {
  const bytes = new TextEncoder().encode(memo)
  if (bytes.length > MAX_DATA_CARRIER_SIZE) {
    throw new Error(
      `OP_RETURN memo exceeds Decred's ${MAX_DATA_CARRIER_SIZE}-byte standard limit (${bytes.length} bytes)`,
    )
  }
  return Buffer.from(nullDataScript(bytes))
}

const varIntSize = (n: number): number => {
  if (n < 0xfd) return 1
  if (n <= 0xffff) return 3
  return 5
}

/** Estimates the full serialized byte length of a Decred v1 P2PKH transaction. */
export const estimateTxSize = (inputCount: number, outputCount: number, memoScriptBytes = 0): number => {
  let size = TX_OVERHEAD_BYTES + inputCount * TX_P2PKH_INPUT_BYTES + outputCount * TX_P2PKH_OUTPUT_BYTES
  if (memoScriptBytes > 0) {
    size += 8 + 2 + varIntSize(memoScriptBytes) + memoScriptBytes
  }
  return size
}

/** Computes a Decred transaction fee in atoms from input/output counts, fee rate (atoms/byte), and optional compiled memo script size. */
export const calculateFee = (inputCount: number, outputCount: number, feeRate: number, memoScriptBytes = 0): number => {
  const bytes = estimateTxSize(inputCount, outputCount, memoScriptBytes)
  const fee = Math.ceil(bytes * feeRate)
  return fee > MIN_TX_FEE ? fee : MIN_TX_FEE
}

export type BuiltUnsignedDecredTx = {
  tx: Transaction
  inputs: UTXO[]
  fee: number
  amount: number
  changeAmount: number
  rawUnsignedTx: string
}

/**
 * Selects UTXOs (largest-first to minimize input count and fees) and builds a
 * canonical unsigned Decred v1 `Transaction` with optional `OP_RETURN` memo.
 */
export const buildUnsignedTx = ({
  utxos,
  sender,
  recipient,
  amount,
  feeRate,
  memo,
  network,
  spendAll = false,
}: {
  utxos: UTXO[]
  sender: Address
  recipient: Address
  amount?: number
  feeRate: number
  memo?: string
  network: Network
  spendAll?: boolean
}): BuiltUnsignedDecredTx => {
  const net = dcrNetwork(network)
  if (!isValidAddress(recipient, net)) {
    throw UtxoError.invalidAddress(recipient, network)
  }
  if (!isValidAddress(sender, net)) {
    throw UtxoError.invalidAddress(sender, network)
  }
  if (!Number.isFinite(feeRate) || feeRate <= 0) {
    throw UtxoError.invalidFeeRate(feeRate, 'Fee rate must be a positive finite number')
  }
  if (utxos.length === 0) {
    throw UtxoError.insufficientBalance(String(amount ?? 'max'), '0', 'DCR')
  }

  const memoScript = memo ? compileMemo(memo) : null
  const memoScriptLen = memoScript ? memoScript.length : 0

  let selected: UTXO[] = []
  let sendAmount = 0
  let fee = 0
  let changeAmount = 0

  if (spendAll) {
    selected = [...utxos]
    const totalInput = selected.reduce((sum, u) => sum + u.value, 0)
    fee = calculateFee(selected.length, 1, feeRate, memoScriptLen)
    sendAmount = totalInput - fee
    if (sendAmount <= 0) {
      throw UtxoError.insufficientBalance(String(fee), String(totalInput), 'DCR')
    }
    if (sendAmount < CHANGE_DUST_THRESHOLD) {
      throw UtxoError.invalidAmount(sendAmount, `below dust threshold of ${CHANGE_DUST_THRESHOLD} atoms`)
    }
  } else {
    if (amount === undefined || !Number.isInteger(amount) || amount <= 0) {
      throw UtxoError.invalidAmount(amount ?? 0, 'Amount must be a positive integer in atoms')
    }
    if (amount < CHANGE_DUST_THRESHOLD) {
      throw UtxoError.invalidAmount(amount, `below dust threshold of ${CHANGE_DUST_THRESHOLD} atoms`)
    }

    // Sort largest-first to keep input count and transaction size minimal
    const sorted = [...utxos].sort((a, b) => b.value - a.value)
    let accumulated = 0
    for (const utxo of sorted) {
      selected.push(utxo)
      accumulated += utxo.value

      const feeWithChange = calculateFee(selected.length, 2, feeRate, memoScriptLen)
      if (accumulated >= amount + feeWithChange + CHANGE_DUST_THRESHOLD) {
        fee = feeWithChange
        changeAmount = accumulated - amount - fee
        break
      }

      const feeNoChange = calculateFee(selected.length, 1, feeRate, memoScriptLen)
      if (accumulated >= amount + feeNoChange) {
        fee = accumulated - amount
        changeAmount = 0
        break
      }
    }

    const minNeeded = amount + calculateFee(selected.length, 1, feeRate, memoScriptLen)
    if (accumulated < minNeeded) {
      throw UtxoError.insufficientBalance(String(minNeeded), String(accumulated), 'DCR')
    }
    sendAmount = amount
  }

  const tx = new Transaction()
  for (const utxo of selected) {
    tx.addInput(outPointFromTxid(utxo.hash, utxo.index, TxTree.Regular), {
      valueIn: BigInt(utxo.value),
    })
  }

  tx.addOutput(BigInt(sendAmount), addressToScript(recipient, net), 0)

  if (changeAmount >= CHANGE_DUST_THRESHOLD) {
    tx.addOutput(BigInt(changeAmount), addressToScript(sender, net), 0)
  }

  if (memoScript) {
    tx.addOutput(BigInt(0), new Uint8Array(memoScript), 0)
  }

  return {
    tx,
    inputs: selected,
    fee,
    amount: sendAmount,
    changeAmount,
    rawUnsignedTx: Buffer.from(tx.serialize()).toString('hex'),
  }
}

/** Resolves the previous output pkScript for a P2PKH UTXO being signed. */
export const resolveUtxoSubScript = (utxo: UTXO, sender: Address, network: Network): Uint8Array => {
  if (utxo.scriptPubKey) {
    return new Uint8Array(Buffer.from(utxo.scriptPubKey, 'hex'))
  }
  if (utxo.witnessUtxo?.script) {
    return new Uint8Array(utxo.witnessUtxo.script)
  }
  return addressToScript(sender, dcrNetwork(network))
}
