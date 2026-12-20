import { FeeRates, TxHash, TxHistoryParams, TxType } from '@xchainjs/xchain-client'
import { Address, Asset, baseAmount } from '@xchainjs/xchain-util'
import { Balance, Tx, TxFrom, TxTo, TxsPage, UTXO, UtxoOnlineDataProvider } from '@xchainjs/xchain-utxo-providers'
import axios, { AxiosInstance } from 'axios'

const DEFAULT_MIN_FEE_RATE = 10 // 10 atoms/byte = 0.0001 DCR/kB (dcrd standard min relay fee)

type InsightAddrResponse = {
  addrStr?: string
  balance?: number
  balanceSat?: number
  unconfirmedBalance?: number
  unconfirmedBalanceSat?: number
}

type InsightUtxoItem = {
  address?: string
  txid: string
  vout: number
  scriptPubKey?: string
  amount?: number
  atoms?: number
  satoshis?: number
  height?: number
  confirmations?: number
}

type InsightTxVin = {
  addr?: string
  value?: number
  valueSat?: number
  amountin?: number
}

type InsightTxVout = {
  value?: number | string
  n: number
  scriptPubKey?: {
    hex?: string
    addresses?: string[]
  }
}

type InsightTx = {
  txid: string
  time?: number
  blocktime?: number
  vin?: InsightTxVin[]
  vout?: InsightTxVout[]
}

type InsightAddrTxsResponse = {
  totalItems?: number
  items?: InsightTx[]
}

type InsightTxsQueryResponse = {
  pagesTotal?: number
  txs?: InsightTx[]
}

const dcrToAtomsNumber = (dcr: number | string | undefined): number => {
  if (dcr === undefined) return 0
  const parsed = typeof dcr === 'number' ? dcr : Number(dcr)
  if (!Number.isFinite(parsed)) return 0
  return Math.round(parsed * 1e8)
}

/**
 * Decred online data provider backed by BitPay Insight-compatible `/insight/api/*`
 * endpoints served by both `data.dcr.pw` (`dcrdata-rs`) and `dcrdata.org` (Go `dcrdata`).
 */
export class DcrdataProvider implements UtxoOnlineDataProvider {
  private readonly baseUrl: string
  private readonly asset: Asset
  private readonly decimals: number
  private readonly http: AxiosInstance

  constructor(baseUrl: string, asset: Asset, decimals = 8, httpClient?: AxiosInstance) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.asset = asset
    this.decimals = decimals
    this.http =
      httpClient ||
      axios.create({
        baseURL: this.baseUrl,
        timeout: 15_000,
      })
  }

  private mapInsightTx(raw: InsightTx): Tx {
    const from: TxFrom[] = (raw.vin || [])
      .filter((vin) => Boolean(vin.addr))
      .map((vin) => {
        const atoms =
          typeof vin.valueSat === 'number' ? Math.round(vin.valueSat) : dcrToAtomsNumber(vin.value ?? vin.amountin ?? 0)
        return {
          from: vin.addr as Address,
          amount: baseAmount(atoms, this.decimals),
          asset: this.asset,
        }
      })

    const to: TxTo[] = (raw.vout || [])
      .filter((vout) => Array.isArray(vout.scriptPubKey?.addresses) && vout.scriptPubKey.addresses.length > 0)
      .map((vout) => ({
        to: vout.scriptPubKey?.addresses?.[0] as Address,
        amount: baseAmount(dcrToAtomsNumber(vout.value), this.decimals),
        asset: this.asset,
      }))

    const ts = raw.blocktime || raw.time || 0
    return {
      asset: this.asset,
      from,
      to,
      date: new Date(ts * 1000),
      type: TxType.Transfer,
      hash: raw.txid,
    }
  }

  async getBalance(address: Address, confirmedOnly = false): Promise<Balance[]> {
    const { data } = await this.http.get<InsightAddrResponse>(`/insight/api/addr/${encodeURIComponent(address)}`)
    const confirmedSat =
      typeof data.balanceSat === 'number' ? Math.round(data.balanceSat) : dcrToAtomsNumber(data.balance)
    const unconfirmedSat = confirmedOnly
      ? 0
      : typeof data.unconfirmedBalanceSat === 'number'
      ? Math.round(data.unconfirmedBalanceSat)
      : dcrToAtomsNumber(data.unconfirmedBalance)
    return [
      {
        asset: this.asset,
        amount: baseAmount(confirmedSat + unconfirmedSat, this.decimals),
      },
    ]
  }

  async getTransactions(params: TxHistoryParams): Promise<TxsPage> {
    const offset = params.offset ?? 0
    const limit = params.limit ?? 10
    try {
      const { data } = await this.http.get<InsightAddrTxsResponse>(
        `/insight/api/addrs/${encodeURIComponent(params.address)}/txs`,
        {
          params: {
            from: offset,
            to: offset + limit,
          },
        },
      )
      const items = Array.isArray(data.items) ? data.items : []
      const txs = items.map((tx) => this.mapInsightTx(tx))
      return {
        total: typeof data.totalItems === 'number' ? data.totalItems : txs.length,
        txs,
      }
    } catch (err) {
      if (!axios.isAxiosError(err) || err.response?.status !== 404) {
        throw err
      }
      // Fallback to BitPay Insight /insight/api/txs?address=...&pageNum=... when /addrs/:addr/txs returns 404.
      const pageNum = limit > 0 ? Math.floor(offset / limit) : 0
      const { data } = await this.http.get<InsightTxsQueryResponse>('/insight/api/txs', {
        params: {
          address: params.address,
          pageNum,
        },
      })
      const items = Array.isArray(data.txs) ? data.txs.slice(0, limit) : []
      const txs = items.map((tx) => this.mapInsightTx(tx))
      return {
        total: typeof data.pagesTotal === 'number' ? data.pagesTotal * Math.max(items.length, limit) : txs.length,
        txs,
      }
    }
  }

  async getTransactionData(txId: string): Promise<Tx> {
    const { data } = await this.http.get<InsightTx>(`/insight/api/tx/${encodeURIComponent(txId)}`)
    return this.mapInsightTx(data)
  }

  async getFeeRates(): Promise<FeeRates> {
    const { data } = await this.http.get<Record<string, number>>('/insight/api/utils/estimatefee', {
      params: { nbBlocks: 6 },
    })
    const rawDcrPerKb = data?.['6'] ?? data?.['2'] ?? Object.values(data || {})[0]
    let atomsPerByte = DEFAULT_MIN_FEE_RATE
    if (typeof rawDcrPerKb === 'number' && Number.isFinite(rawDcrPerKb) && rawDcrPerKb > 0) {
      atomsPerByte = Math.max(DEFAULT_MIN_FEE_RATE, Math.ceil((rawDcrPerKb * 1e8) / 1000))
    }
    return {
      average: atomsPerByte,
      fast: atomsPerByte,
      fastest: Math.max(Math.ceil(atomsPerByte * 1.5), atomsPerByte + 5),
    }
  }

  private async fetchUtxos(address: Address, confirmedOnly: boolean): Promise<UTXO[]> {
    const { data } = await this.http.get<InsightUtxoItem[]>(`/insight/api/addr/${encodeURIComponent(address)}/utxo`)
    if (!Array.isArray(data)) return []
    const utxos: UTXO[] = []
    for (const item of data) {
      const confirmations = item.confirmations ?? 0
      if (confirmedOnly && confirmations < 1) continue
      const value =
        typeof item.atoms === 'number'
          ? Math.round(item.atoms)
          : typeof item.satoshis === 'number'
          ? Math.round(item.satoshis)
          : dcrToAtomsNumber(item.amount)
      if (!item.txid || !Number.isInteger(item.vout) || value <= 0) continue
      const scriptHex = item.scriptPubKey
      utxos.push({
        hash: item.txid,
        index: item.vout,
        value,
        ...(scriptHex
          ? {
              scriptPubKey: scriptHex,
              witnessUtxo: {
                value,
                script: Buffer.from(scriptHex, 'hex'),
              },
            }
          : {}),
      })
    }
    return utxos
  }

  async getConfirmedUnspentTxs(address: Address): Promise<UTXO[]> {
    return this.fetchUtxos(address, true)
  }

  async getUnspentTxs(address: Address): Promise<UTXO[]> {
    return this.fetchUtxos(address, false)
  }

  async broadcastTx(txHex: string): Promise<TxHash> {
    const { data } = await this.http.post<{ txid?: string }>('/insight/api/tx/send', {
      rawtx: txHex,
    })
    if (!data?.txid) {
      throw new Error('Decred broadcast response missing txid')
    }
    return data.txid
  }
}
